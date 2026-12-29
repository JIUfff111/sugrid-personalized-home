import type { Login } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, missing, pageOf, type Data } from "@/lib/trade";
import { nextUpdate } from "@/modules/auth/profile";
import { applyCell, dropFormulaResults, type Book, type BookDetail, type Change, type Revision, type Snapshot } from "./model";
import { available, checkVersion, digest, recordWrite, summary, withBook, type Context } from "./store";
import { validateSnapshot, versionOf } from "./validate";

export function structuralVersion(book: Book) {
  const state = db.prepare("SELECT structuralVersion FROM workbook_collaboration_state WHERE workbookId=?").pluck().get(book.id);
  return typeof state === "number" ? state : book.version;
}

export function changesSince(id: string, from: number, through: number): Change[] {
  return db.prepare<[string, number, number], Omit<Change, "cell"> & { cell: string }>(`SELECT version, sheetId, rowIndex AS row,
    columnIndex AS col, cell FROM workbook_cell_changes WHERE workbookId=? AND version>? AND version<=? ORDER BY version`)
    .all(id, from, through).map(row => ({ ...row, cell: JSON.parse(row.cell) }));
}

// Legacy databases retain a full snapshot at structural edits and checkpoints.
// A gap between two cell revisions must never silently restore a partial book.
export function readVersion(id: string, target: number): Snapshot {
  const base = db.prepare<[string, number], { version: number; snapshot: string }>(`SELECT version, snapshot FROM workbook_versions
    WHERE workbookId=? AND version<=? ORDER BY version DESC LIMIT 1`).get(id, target);
  if (!base) missing("找不到指定工作簿版本");
  const snapshot = validateSnapshot(JSON.parse(base.snapshot));
  if (base.version === target) return snapshot;
  const changes = changesSince(id, base.version, target);
  if (changes.length !== target - base.version) conflict("工作簿历史记录不完整，无法读取此版本");
  for (const point of changes) {
    if (!Object.hasOwn(snapshot.sheets, point.sheetId)) conflict("此版本引用的工作表不存在");
    applyCell(snapshot, point, point.cell);
  }
  dropFormulaResults(snapshot);
  return validateSnapshot(snapshot);
}

export function checkpoint(id: string, version: number, snapshot: Snapshot, reason: Revision["reason"],
  actor: string, time: string, restoredFrom: number | null = null) {
  db.prepare(`INSERT INTO workbook_versions(workbookId,version,snapshot,reason,restoredFromVersion,createdBy,createdAt)
    VALUES(?,?,?,?,?,?,?)`).run(id, version, JSON.stringify(snapshot), reason, restoredFrom, actor, time);
}

export function resetStructure(id: string, version: number) {
  db.prepare(`INSERT INTO workbook_collaboration_state(workbookId,structuralVersion,historyFloor,snapshotVersion) VALUES(?,?,?,?)
    ON CONFLICT(workbookId) DO UPDATE SET structuralVersion=excluded.structuralVersion,historyFloor=excluded.historyFloor,
    snapshotVersion=excluded.snapshotVersion`).run(id, version, version, version);
}

export function advance({ book, user }: Context, snapshot: Snapshot, time: string, reason: "save" | "restore", restoredFrom?: number) {
  const next = book.version + 1;
  checkpoint(book.id, next, snapshot, reason, user.id, time, restoredFrom);
  const updated = db.prepare(`UPDATE workbooks SET version=?,updatedBy=?,updatedAt=? WHERE id=? AND version=? AND deletedAt IS NULL`)
    .run(next, user.id, time, book.id, book.version);
  if (updated.changes !== 1) conflict("工作簿版本已变化，请核对后重试");
  return next;
}

export function detail(context: Context, book = context.book, version = book.version): BookDetail {
  const snapshot = readVersion(book.id, version);
  snapshot.name = book.name;
  return { ...book, version, snapshot, permissions: context.permissions };
}

export function history(login: Login, id: string, params: URLSearchParams) {
  return withBook(login, id, "read", ({ book }) => {
    const versions = `SELECT version,reason,restoredFromVersion,createdBy,createdAt FROM workbook_versions WHERE workbookId=?
      UNION ALL SELECT version,'save',NULL,createdBy,createdAt FROM workbook_cell_changes c WHERE workbookId=?
      AND NOT EXISTS(SELECT 1 FROM workbook_versions h WHERE h.workbookId=c.workbookId AND h.version=c.version)`;
    const total = db.prepare(`SELECT COUNT(*) FROM (${versions})`).pluck().get(id, id) as number;
    const pagination = pageOf(total, params, 100);
    const items = db.prepare<[string, string, number, number], Revision>(`SELECT v.version, v.reason, v.restoredFromVersion,
      v.createdAt, COALESCE(NULLIF(u.realName,''),u.username,'已删除账号') AS createdByName FROM (${versions}) v
      LEFT JOIN users u ON u.id=v.createdBy ORDER BY v.version DESC LIMIT ? OFFSET ?`)
      .all(id, id, pagination.pageSize, (pagination.page - 1) * pagination.pageSize);
    return { items, pagination, version: book.version };
  });
}

export function checkLease({ book, login }: Context, token: unknown) {
  if (typeof token !== "string" || !token || token.length > 200 || !db.prepare(`SELECT 1 FROM workbook_edit_leases
    WHERE workbookId=? AND userId=? AND sessionId=? AND tokenHash=? AND expiresAt>?`)
    .get(book.id, login.userId, login.id, digest(token), new Date().toISOString())) {
    conflict("整表编辑权已失效，请重新取得编辑权后再保存", { kind: "lease_lost" });
  }
}

function restoredSnapshot(book: Book, version: number) {
  if (version >= book.version) missing("请选择当前版本之前的记录");
  const snapshot = readVersion(book.id, version);
  // A historical cell-only version needs an FK target for restoredFromVersion.
  db.prepare(`INSERT OR IGNORE INTO workbook_versions(workbookId,version,snapshot,reason,createdBy,createdAt)
    SELECT workbookId,version,?,'save',createdBy,createdAt FROM workbook_cell_changes WHERE workbookId=? AND version=?`)
    .run(JSON.stringify(snapshot), book.id, version);
  return snapshot;
}

export function replaceContents(login: Login, id: string, input: Data, mode: "save" | "restore") {
  const restore = mode === "restore";
  const expected = versionOf(restore ? input.expectedVersion : input.version);
  const target = restore ? versionOf(input.version) : undefined;
  const snapshot = restore ? undefined : validateSnapshot(input.snapshot);
  const fingerprint = snapshot ? digest(JSON.stringify(snapshot)) : undefined;
  return withBook(login, id, restore ? "admin" : "edit", context => {
    const { book } = context;
    const result = recordWrite(login, mode, input.operationId, { id, expected, target, fingerprint }, () => {
      available(book, true);
      checkLease(context, input.lockToken);
      checkVersion(book, expected);
      const data = snapshot ?? restoredSnapshot(book, target!);
      if (snapshot && data.id !== readVersion(id, expected).id) conflict("当前编辑内容属于其他工作簿，请重新打开");
      data.name = book.name;
      const version = advance(context, validateSnapshot(data), nextUpdate(book.updatedAt), mode, target);
      resetStructure(id, version);
      return { version };
    });
    const latest = summary(login, id);
    if (latest.version !== result.version) conflict("操作已保存，随后工作簿又发生了变化，请重新读取", { kind: "version", version: latest.version });
    return detail(context, latest);
  });
}
