import { loginUser, USER_ROLES, type AuthUser, type Login } from "@/lib/auth";
import db from "@/lib/db";
import { invalid, pageOf, text } from "@/lib/trade";
import { publicUser } from "./accounts";
import { userStatuses } from "./grants";

export function userDirectory(login: Login, params: URLSearchParams) {
  return db.transaction(() => {
    const actor = loginUser(login, "admin");
    const visibility = actor.isSystemAccount ? "1=1" : "u.isSystemAccount = 0";
    const clauses = [visibility, "u.status <> 'deleted'"];
    const values: string[] = [];
    const search = text(params.get("search"));
    if (search) {
      clauses.push(`(instr(lower(u.username),lower(?)) OR instr(lower(u.realName),lower(?)) OR EXISTS (
        SELECT 1 FROM user_warehouses g JOIN warehouses w ON w.id=g.warehouseId WHERE g.userId=u.id AND
        (instr(lower(COALESCE(NULLIF(w.name,''),w.warehouseName)),lower(?)) OR instr(lower(w.code),lower(?)))))`);
      values.push(search, search, search, search);
    }
    for (const key of ["role", "status"] as const) {
      const value = params.get(key);
      if (!value || value === "all") continue;
      const allowed: readonly string[] = key === "role" ? USER_ROLES : userStatuses;
      if (!allowed.includes(value)) invalid("角色或账号状态不正确");
      clauses.push(`u.${key} = ?`);
      values.push(value);
    }
    const warehouse = text(params.get("warehouseId"));
    if (warehouse && warehouse !== "all") {
      clauses.push("EXISTS (SELECT 1 FROM user_warehouses g WHERE g.userId = u.id AND g.warehouseId = ?)");
      values.push(warehouse);
    }
    const where = clauses.join(" AND ");
    const pending = db.prepare(`SELECT COUNT(*) FROM users u WHERE ${visibility} AND u.status='pending'`).pluck().get() as number;
    const total = db.prepare(`SELECT COUNT(*) FROM users u WHERE ${where}`).pluck().get(...values) as number;
    const pagination = params.has("page") || params.has("pageSize") ? pageOf(total, params)
      : { page: 1, pageSize: total, total, totalPages: Number(total > 0) };
    const { page, pageSize } = pagination;
    const ids = db.prepare(`SELECT u.id FROM users u WHERE ${where} ORDER BY u.createdAt DESC, u.id LIMIT ? OFFSET ?`)
      .pluck().all(...values, pageSize, (page - 1) * pageSize) as string[];
    const users = ids.map(id => publicUser(id)!);
    const warehouses = db.prepare<[], AuthUser["warehouses"][number]>(`SELECT id, code,
      COALESCE(NULLIF(name,''),warehouseName,code) AS name, status, isDefault FROM warehouses
      ORDER BY isDefault DESC, name COLLATE NOCASE, id`).all();
    return { users, pagination, pending, warehouses };
  }).immediate();
}
