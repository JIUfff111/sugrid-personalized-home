import { createHash } from "node:crypto";
import { AuthError, loginUser, type Login, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { runOperation } from "@/lib/operation";
import { conflict, missing } from "@/lib/trade";
import { getWorkbookPermission, type WorkbookCategory, type WorkbookPermission } from "@/lib/workbook-access";
import type { Book, Lock } from "./model";

export type Context = { login: Login; user: SessionUser; book: Book; permissions: WorkbookPermission };
export type Access = "read" | "edit" | "download" | "admin";

export function permission(user: SessionUser, category: WorkbookCategory, access: Access) {
  const grant = getWorkbookPermission(user, category);
  if (grant.access === "none") missing("工作簿不存在或没有查看权限");
  if (access === "admin" && user.role !== "admin") throw new AuthError("FORBIDDEN", "仅管理员可办理此操作");
  if (access === "edit" && grant.access !== "edit") throw new AuthError("FORBIDDEN", "没有此分类的编辑权限");
  if (access === "download" && !grant.canDownload) throw new AuthError("FORBIDDEN", "没有此分类的下载权限");
  return grant;
}

// Both lease tables use the same authorisation and session expiry rules.
export function pruneLocks(id?: string) {
  const now = new Date().toISOString();
  for (const table of ["workbook_edit_leases", "workbook_cell_leases"]) {
    db.prepare(`DELETE FROM ${table} AS l WHERE (? IS NULL OR l.workbookId=?) AND
      (l.expiresAt<=? OR NOT EXISTS (
        SELECT 1 FROM sessions s JOIN users u ON u.id=s.userId JOIN workbooks w ON w.id=l.workbookId
        WHERE s.id=l.sessionId AND s.userId=l.userId AND s.revokedAt IS NULL AND s.expiresAt>?
          AND u.status='active' AND w.deletedAt IS NULL AND (u.role='admin' OR EXISTS (
            SELECT 1 FROM user_workbook_permissions g WHERE g.userId=u.id AND g.category=w.category AND g.access='edit'))
      ))`).run(id ?? null, id ?? null, now, now);
  }
}

type Row = Omit<Book, "lock"> & {
  editorId?: string; editorSession?: string; editorName: string; expiresAt: string;
};

export function summaryRows(login: Login, clause: string, values: (string | number)[]) {
  const rows = db.prepare<(string | number)[], Row>(`SELECT w.id, w.name, w.version, w.category, w.createdAt, w.updatedAt,
    w.deletedAt, w.originalFileName, COALESCE(NULLIF(a.realName,''),a.username,'已删除账号') AS createdByName,
    COALESCE(NULLIF(b.realName,''),b.username,'已删除账号') AS updatedByName, l.userId AS editorId, l.sessionId AS editorSession,
    l.expiresAt, COALESCE(NULLIF(e.realName,''),e.username) AS editorName
    FROM workbooks w LEFT JOIN users a ON a.id=w.createdBy LEFT JOIN users b ON b.id=w.updatedBy
    LEFT JOIN workbook_edit_leases l ON l.workbookId=w.id LEFT JOIN users e ON e.id=l.userId WHERE ${clause}`).all(...values);
  return rows.map(({ editorId, editorSession, editorName, expiresAt, ...book }): Book => {
    const owner: Lock["owner"] = editorSession === login.id ? "same-session" : editorId === login.userId ? "same-account" : "other";
    return { ...book, lock: editorId ? { owner, editorName, expiresAt } : null };
  });
}

export function summary(login: Login, id: string) {
  const row = summaryRows(login, "w.id=?", [id])[0];
  if (!row) missing("工作簿不存在");
  return row;
}

export function withBook<T>(login: Login, id: string, access: Access, run: (context: Context) => T, includeDeleted = false) {
  return db.transaction(() => {
    const user = loginUser(login);
    pruneLocks(id);
    const book = summary(login, id);
    if (book.deletedAt && !includeDeleted) missing("工作簿已移入回收站");
    const permissions = permission(user, book.category, access);
    return run({ login, book, user, permissions });
  }).immediate();
}

export function digest(value: string | Uint8Array) {
  return createHash("sha256").update(value).digest("hex");
}

// Call only after checking current category access inside the surrounding transaction.
// Receipts carry references, never lock credentials, files or full snapshots.
export function recordWrite<T>(login: Login, action: string, operationId: unknown, payload: unknown, write: () => T) {
  if (operationId === undefined) return write();
  return runOperation({ actorId: login.userId, action: "workbook." + action, operationId, payload,
    authorize: () => { loginUser(login); } }, write);
}

export function checkVersion(book: Book, expected: unknown) {
  if (expected !== book.version) conflict("工作簿已更新，请核对最新版本。当前输入已保留", { kind: "version", version: book.version });
}

export function available(book: Book, exclusive = false) {
  if (!exclusive && book.lock) conflict(book.lock.editorName + " 正在整表编辑", { kind: "locked", lock: book.lock });
  const row = db.prepare(`SELECT COALESCE(NULLIF(u.realName,''),u.username) AS name FROM workbook_cell_leases l
    JOIN users u ON u.id=l.userId WHERE l.workbookId=? LIMIT 1`).pluck().get(book.id);
  if (row) conflict(row + " 正在填写单元格，请稍后再试", { kind: "cell_busy" });
}
