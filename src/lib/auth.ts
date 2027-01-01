import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { publicUser } from "@/modules/auth/accounts";
import { activeSession, LEGACY_SESSION_COOKIE, refreshSession, SESSION_COOKIE, sessionUser } from "@/modules/auth/sessions";
import { errorResponse } from "./api-helpers";
import db from "./db";
import type { WorkbookPermissions } from "./workbook-access";

export const USER_ROLES = ["admin", "warehouse_manager", "viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface SessionUser {
  id: string;
  username: string;
  realName: string | null;
  role: UserRole;
  status: "active" | "pending" | "rejected" | "disabled" | "deleted";
  isSystemAccount: boolean;
  canViewInventory: boolean;
  canEditInventory: boolean;
  workbookPermissions: WorkbookPermissions;
  createdAt: string;
  updatedAt?: string;
  warehouses: Array<{ id: string; code: string; name: string; status: string; isDefault: number }>;
}

export type AuthUser = SessionUser;

export class AuthError extends Error {
  readonly status: 401 | 403;

  constructor(readonly code: "UNAUTHORIZED" | "FORBIDDEN", message: string) {
    super(message);
    this.status = code === "UNAUTHORIZED" ? 401 : 403;
  }
}

export function authErrorResponse(error: unknown) {
  if (!(error instanceof AuthError)) return null;
  return NextResponse.json(errorResponse(error.code, error.message), {
    status: error.status, headers: { "Cache-Control": "no-store" },
  });
}

// A present current cookie always wins, even if expired. Never switch accounts on a failed check.
export async function browserSessions() {
  const store = await cookies();
  const names = [SESSION_COOKIE, LEGACY_SESSION_COOKIE] as const;
  return names.flatMap(name => {
    const cookie = store.get(name);
    return cookie ? [{ name, token: cookie.value }] : [];
  });
}

export async function getCurrentUser() {
  const [current] = await browserSessions();
  const user = current?.token ? sessionUser(current.token, current.name) : null;
  return user?.status === "active" && USER_ROLES.includes(user.role) ? user : null;
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new AuthError("UNAUTHORIZED", "登录已失效，请重新登录");
  return user;
}

export async function requireRole(...roles: UserRole[]) {
  const user = await requireUser();
  if (roles.length && !roles.includes(user.role)) throw new AuthError("FORBIDDEN", "没有执行此操作的权限");
  return user;
}

export type Login = { id: string; userId: string };

export async function requireLogin() {
  const [current] = await browserSessions();
  const login = current?.token && activeSession(current.token, current.name);
  if (!login) throw new AuthError("UNAUTHORIZED", "登录已失效，请重新登录");
  return login;
}

// Re-read session and grants inside the transaction, after any asynchronous work.
export function loginUser(login: Login, role?: UserRole) {
  const user = publicUser(login.userId);
  if (user?.status !== "active" || !USER_ROLES.includes(user.role) || !refreshSession(login.id, login.userId)) {
    throw new AuthError("UNAUTHORIZED", "登录已失效，请重新登录");
  }
  if (role && role !== user.role) throw new AuthError("FORBIDDEN", "没有执行此操作的权限");
  return user;
}

export function assertInventoryView(user: AuthUser) {
  if (!user.isSystemAccount && !user.canViewInventory) throw new AuthError("FORBIDDEN", "该账号没有查看库存机器的权限");
}

export function assertWarehouseAccess(user: AuthUser, warehouseId: string) {
  const active = db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND status = 'active'").get(warehouseId);
  const assigned = user.warehouses.some(warehouse => warehouse.id === warehouseId && warehouse.status === "active");
  if (!active || (user.role === "warehouse_manager" && !assigned)) throw new AuthError("FORBIDDEN", "无权访问该仓库");
}

export function warehouseScope(user: AuthUser, requestedId?: string | null, alias = ""): { sql: string; params: string[] } {
  if (alias && !/^[A-Za-z_][A-Za-z_0-9]*$/.test(alias)) throw new Error("无效的仓库查询别名");
  const column = alias ? `${alias}.warehouseId` : "warehouseId";
  if (requestedId) {
    assertWarehouseAccess(user, requestedId);
    return { sql: `${column} = ?`, params: [requestedId] };
  }
  if (user.role === "admin" || user.role === "viewer") return { sql: "1 = 1", params: [] };
  const ids = user.warehouses.filter(warehouse => warehouse.status === "active").map(warehouse => warehouse.id);
  if (!ids.length) return { sql: "0 = 1", params: [] };
  return { sql: `${column} IN (${ids.map(() => "?").join(",")})`, params: ids };
}
