import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import type { AuthUser } from "@/lib/auth";
import type { WorkbookCategory, WorkbookPermissions } from "@/lib/workbook-access";

type UserRow = Pick<AuthUser, "id" | "username" | "realName" | "role" | "status" | "createdAt" | "updatedAt"> & {
  isSystemAccount: number;
  canViewInventory: number;
  canEditInventory: number;
};

type GrantRow = { category: WorkbookCategory; access: "read" | "edit"; canDownload: number };

function workbookGrants(id: string) {
  const permissions: WorkbookPermissions = {
    daily: { access: "none", canDownload: false },
    "after-sales": { access: "none", canDownload: false },
  };
  const rows = db.prepare<[string], GrantRow>(
    "SELECT category, access, canDownload FROM user_workbook_permissions WHERE userId = ?",
  ).all(id);
  for (const row of rows) {
    permissions[row.category] = { access: row.access, canDownload: row.canDownload === 1 };
  }
  return permissions;
}

export function publicUser(id: string): AuthUser | null {
  // Keep credentials out of the account projection used by every API response.
  const row = db.prepare<[string], UserRow>(`
    SELECT id, username, realName, role, status, createdAt, updatedAt,
      isSystemAccount, canViewInventory, canEditInventory FROM users WHERE id = ?
  `).get(id);
  if (!row || row.status === "deleted") return null;
  const viewer = row.role === "viewer";
  const isSystemAccount = row.isSystemAccount === 1;
  const canViewInventory = isSystemAccount || viewer || row.canViewInventory === 1;
  const warehouses = viewer ? [] : db.prepare<[string], AuthUser["warehouses"][number]>(`
    SELECT w.id, w.code, COALESCE(NULLIF(w.name,''), w.warehouseName, w.code) AS name, w.status, w.isDefault
    FROM user_warehouses uw JOIN warehouses w ON w.id = uw.warehouseId
    WHERE uw.userId = ? ORDER BY w.isDefault DESC, w.name COLLATE NOCASE
  `).all(id);
  return {
    ...row, isSystemAccount, canViewInventory,
    canEditInventory: !viewer && canViewInventory && (isSystemAccount || row.canEditInventory === 1),
    workbookPermissions: workbookGrants(id), warehouses,
  };
}

export function findCredentials(username: string) {
  return db.prepare<[string], { id: string; password: string }>(
    "SELECT id, password FROM users WHERE username = ? COLLATE NOCASE",
  ).get(username);
}

export function upgradePassword(id: string, encoded: string) {
  db.prepare("UPDATE users SET password = ?, updatedAt = ? WHERE id = ?").run(encoded, new Date().toISOString(), id);
}

export class UsernameTaken extends Error {}

export function createPendingAccount(username: string, realName: string, encoded: string) {
  return db.transaction(() => {
    if (findCredentials(username)) throw new UsernameTaken("用户名已存在");
    const id = `user_${randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO users (id, username, realName, password, role, status, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 'warehouse_manager', 'pending', ?, ?)`)
      .run(id, username, realName || null, encoded, now, now);
    const user = publicUser(id);
    if (!user) throw new Error("新账号读取失败");
    return user;
  }).immediate();
}
