import { randomBytes } from "node:crypto";
import type { Login } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, invalid, text, type Data } from "@/lib/trade";
import { nextUpdate } from "@/modules/auth/profile";
import { applyCell, dropFormulaResults, type Cell, type CellLock, type Change, type Collaboration,
  type Claim, type Lease, type Location, type Value } from "./model";
import { available, checkVersion, digest, withBook, type Context } from "./store";
import { cellValue, editableCell, identifier, location, validateSnapshot, versionOf } from "./validate";
import { advance, changesSince, checkLease, readVersion, structuralVersion } from "./versions";

const expires = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const issueToken = () => randomBytes(32).toString("base64url");

export function wholeLease(login: Login, id: string, input: Data): Lease {
  return withBook(login, id, "edit", context => {
    const { book, user } = context;
    const expiresAt = expires(60);
    if (input.expectedVersion !== undefined) checkVersion(book, input.expectedVersion);
    let token: string;
    if (input.lockToken !== undefined) {
      checkLease(context, input.lockToken);
      token = text(input.lockToken);
      db.prepare("UPDATE workbook_edit_leases SET expiresAt=? WHERE workbookId=?").run(expiresAt, id);
    } else {
      available(book);
      token = issueToken();
      db.prepare(`INSERT INTO workbook_edit_leases(workbookId,userId,sessionId,tokenHash,expiresAt)
        VALUES(?,?,?,?,?)`).run(id, user.id, login.id, digest(token), expiresAt);
    }
    return { version: book.version, editorName: user.realName || user.username, token, expiresAt };
  });
}

export function releaseWhole(login: Login, id: string, input: Data) {
  return withBook(login, id, "read", () => {
    const released = db.prepare(`DELETE FROM workbook_edit_leases WHERE workbookId=? AND userId=? AND sessionId=? AND tokenHash=?`)
      .run(id, login.userId, login.id, digest(text(input.lockToken))).changes;
    return { released: released === 1 };
  });
}

export function collaboration(login: Login, id: string, params: URLSearchParams): Collaboration {
  const since = versionOf(Number(params.get("since") ?? 1));
  const page = text(params.get("pageId"));
  return withBook(login, id, "read", ({ book, permissions }) => {
    const structural = structuralVersion(book);
    const locks = db.prepare<[string, string, string], CellLock & { mine: boolean }>(`SELECT l.sheetId,l.rowIndex AS row,
      l.columnIndex AS col,COALESCE(NULLIF(u.realName,''),u.username) AS editorName,l.expiresAt,
      l.sessionId=? AND l.pageId=? AS mine FROM workbook_cell_leases l JOIN users u ON u.id=l.userId WHERE l.workbookId=?`)
      .all(login.id, page, id).map(lock => ({ ...lock, mine: !!lock.mine }));
    const compare = book.version - since;
    let requiresReload = since < structural || compare > 500 || compare < 0;
    const changes = !requiresReload && compare ? changesSince(id, since, book.version) : [];
    if (changes.length !== compare || JSON.stringify(changes).length > 1_000_000) requiresReload = true;
    return { version: book.version, structuralVersion: structural, name: book.name, permissions, locks,
      exclusiveLock: book.lock, requiresReload, changes: requiresReload ? [] : changes };
  });
}

type CellLease = { sessionId: string; pageId: string; baseVersion: number; tokenHash: string; editorName: string };
type Previous = Omit<Change, "cell"> & { cell: string; sessionId: string; pageId: string; operationHash: string };

function replay(context: Context, page: string, operationId: string, operationHash: string) {
  const prior = db.prepare<[string, string], Previous>(`SELECT version, sheetId, rowIndex AS row, columnIndex AS col,
    cell, sessionId, pageId, operationHash FROM workbook_cell_changes WHERE workbookId=? AND operationId=?`)
    .get(context.book.id, operationId);
  if (!prior) return;
  if (prior.sessionId !== context.login.id || prior.pageId !== page || prior.operationHash !== operationHash) {
    conflict("此操作编号已用于另一项修改", { kind: "operation_conflict" });
  }
  const { sheetId, row, col, version, cell } = prior;
  return { change: { sheetId, row, col, version, cell: JSON.parse(cell) as Cell } };
}

function withValue(current: Cell, value: Value): Cell {
  if (value === null) return current?.s ? { s: current.s } : null;
  const t = typeof value === "boolean" ? 3 : typeof value === "number" ? 2 : 4;
  return { ...current, t, v: value };
}

function saveCell(context: Context, point: Location, page: string, base: number, value: Value,
  operationId: string, hash: string, snapshot: ReturnType<typeof readVersion>, current: Cell) {
  const { login, book } = context;
  const cell = withValue(current, value);
  applyCell(snapshot, point, cell);
  dropFormulaResults(snapshot);
  const now = nextUpdate(book.updatedAt);
  const version = advance(context, validateSnapshot(snapshot), now, "save");
  db.prepare(`INSERT INTO workbook_cell_changes(workbookId,version,sheetId,rowIndex,columnIndex,cell,value,baseVersion,
    operationId,operationHash,pageId,sessionId,createdBy,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(book.id, version, point.sheetId, point.row, point.col, JSON.stringify(cell), JSON.stringify(value), base,
      operationId, hash, page, login.id, login.userId, now);
  // Keep the head, each 32nd checkpoint, all structural edits and every restore source.
  if (book.version % 32 !== 0) {
    db.prepare(`DELETE FROM workbook_versions AS h WHERE workbookId=? AND version=?
      AND EXISTS(SELECT 1 FROM workbook_cell_changes c WHERE c.workbookId=h.workbookId AND c.version=h.version)
      AND NOT EXISTS(SELECT 1 FROM workbook_versions r WHERE r.workbookId=h.workbookId AND r.restoredFromVersion=h.version)`)
      .run(book.id, book.version);
  }
  return { change: { ...point, version, cell } };
}

function cellRevision(context: Context, point: Location) {
  const { book } = context;
  const structural = structuralVersion(book);
  const latest = db.prepare(`SELECT MAX(version) FROM workbook_cell_changes WHERE workbookId=? AND sheetId=?
    AND rowIndex=? AND columnIndex=? AND version>?`).pluck().get(book.id, point.sheetId, point.row, point.col, structural);
  return { structural, revision: typeof latest === "number" ? latest : structural };
}

function claim(context: Context, point: Location, page: string, revision: number, current: Cell): Claim {
  const { login, book } = context;
  const lockToken = issueToken();
  const expiresAt = expires(30);
  db.prepare(`INSERT OR REPLACE INTO workbook_cell_leases(workbookId,sheetId,rowIndex,columnIndex,userId,sessionId,
    pageId,tokenHash,baseVersion,expiresAt) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(book.id, point.sheetId, point.row, point.col, login.userId, login.id, page, digest(lockToken), revision, expiresAt);
  return { lockToken, expiresAt, baseVersion: revision, cell: current };
}

export function cellAction(login: Login, id: string, body: Data) {
  const point = location(body);
  const page = identifier(body.pageId, "工作页标识");
  const action = text(body.action);
  if (!["release", "renew", "claim", "select", "commit", "read-cell", "save-cell"].includes(action)) invalid("请选择有效的填写操作");
  const writing = action === "commit" || action === "save-cell";
  const value = writing ? cellValue(body.value) : null;
  const operationId = writing ? identifier(body.operationId, "操作标识") : "";
  const base = ["renew", "release", "read-cell"].includes(action) ? 0 : versionOf(body.baseVersion);
  const hash = digest(JSON.stringify([action, point.sheetId, point.row, point.col, base, value]));
  const key = [id, point.sheetId, point.row, point.col] as const;
  return withBook(login, id, action === "release" ? "read" : "edit", context => {
    const { book } = context;
    const previous = writing && replay(context, page, operationId, hash);
    if (previous) return previous;
    const lease = db.prepare<[string, string, number, number], CellLease>(`SELECT l.sessionId, l.pageId,
      l.baseVersion, l.tokenHash, COALESCE(NULLIF(u.realName,''),u.username) AS editorName FROM workbook_cell_leases l
      JOIN users u ON u.id=l.userId WHERE l.workbookId=? AND l.sheetId=? AND l.rowIndex=? AND l.columnIndex=?`).get(...key);
    const mine = lease?.sessionId === login.id && lease.pageId === page;
    const valid = mine && lease.tokenHash === digest(text(body.lockToken));
    function release() {
      return db.prepare(`DELETE FROM workbook_cell_leases WHERE workbookId=? AND sheetId=? AND rowIndex=? AND columnIndex=?`)
        .run(...key).changes > 0;
    }
    if (action === "release") return { released: valid && release() };
    if (book.lock) conflict(book.lock.editorName + " 正在整表编辑", { kind: "locked" });
    if ((action === "commit" || action === "renew") && !valid) conflict("单元格占用已失效，请重新取得编辑权", { kind: "lease_lost" });
    if (action === "renew") {
      const expiresAt = expires(30);
      db.prepare(`UPDATE workbook_cell_leases SET expiresAt=? WHERE workbookId=? AND sheetId=? AND rowIndex=? AND columnIndex=?`)
        .run(expiresAt, ...key);
      return { expiresAt };
    }
    if (lease && !mine && action !== "read-cell") conflict(lease.editorName + " 正在编辑此单元格", { kind: "cell_busy" });
    const { structural, revision } = cellRevision(context, point);
    const known = action === "read-cell" ? versionOf(body.workbookVersion) : base;
    if (known < structural || known > book.version) conflict("工作表结构已更新，请重新核对位置", { kind: "structure", version: book.version });
    const snapshot = readVersion(id, book.version);
    const current = editableCell(snapshot, point);
    if (action === "read-cell") return { baseVersion: revision, cell: current };
    if (base < revision || (writing && (base !== revision || (lease && lease.baseVersion !== base)))) {
      conflict("此单元格已有新内容，请核对后再保存", { kind: "cell_changed", cell: current, baseVersion: revision });
    }
    if (!writing) {
      if (mine && body.lockToken && !valid) conflict("单元格占用已变化", { kind: "lease_lost" });
      if (body.previousLockToken) {
        db.prepare("DELETE FROM workbook_cell_leases WHERE workbookId=? AND sessionId=? AND pageId=? AND tokenHash=?")
          .run(id, login.id, page, digest(text(body.previousLockToken)));
      }
      return claim(context, point, page, revision, current);
    }
    const saved = saveCell(context, point, page, base, value, operationId, hash, snapshot, current);
    if (mine) release();
    return saved;
  });
}
