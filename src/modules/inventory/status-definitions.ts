import { randomUUID } from "node:crypto";
import { warehouseScope, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { commit, conflict, duplicate, invalid, notFound, revisionOf, text, type Payload } from "./action-support";
import type { StatusDefinition } from "./action-types";

type DefinitionRow = {
  id: string; name: string; color: string; isActive: number; allowStockOperations: number;
  updatedAt: string; machineCount: number;
};

export function definitions(user: SessionUser, activeOnly = false): StatusDefinition[] {
  const scope = warehouseScope(user, null, "i");
  const rows = db.prepare<string[], DefinitionRow>(`
    SELECT d.id,d.name,d.color,d.isActive,d.allowStockOperations,d.updatedAt,COUNT(i.id) AS machineCount
    FROM inventory_status_definitions d
    LEFT JOIN inventory_status_records r ON r.definitionId=d.id AND r.closedAt IS NULL
    LEFT JOIN inventory i ON i.id=r.inventoryId AND i.currentStatusRecordId=r.id AND i.deleted=0 AND i.status='custom' AND ${scope.sql}
    ${activeOnly ? "WHERE d.isActive=1" : ""} GROUP BY d.id ORDER BY d.createdAt,d.id
  `).all(...scope.params);
  return rows.map(({ machineCount, ...row }) => ({
    id: row.id, name: row.name, color: row.color, isActive: row.isActive === 1,
    allowStockOperations: row.allowStockOperations === 1, machineCount, revision: revisionOf(row),
  }));
}

export function saveDefinition(user: SessionUser, body: Payload, editing: boolean) {
  return commit(user, "admin", editing ? "status-definition:edit" : "status-definition:create", body, () => {
    const id = editing ? text(body.id) : randomUUID();
    const current = editing ? definitions(user).find(row => row.id === id) : undefined;
    if (editing && !current) notFound("状态定义不存在");
    if (current && current.revision !== body.expectedRevision) conflict("状态定义已变化，请刷新后重试", [], true);
    const name = text(body.name ?? current?.name);
    const color = text(body.color ?? current?.color ?? "#2563eb");
    const allow = body.allowStockOperations ?? current?.allowStockOperations ?? false;
    const active = body.isActive ?? current?.isActive ?? true;
    if (!name || name.length > 30 || /\p{Cc}/u.test(name)) invalid("请填写 1 至 30 字的状态名称", "name");
    if (!/^#[0-9a-f]{6}$/i.test(color)) invalid("请选择有效的状态颜色", "color");
    if (typeof active !== "boolean" || typeof allow !== "boolean") invalid("请确认启用状态和默认业务资格");
    if (db.prepare("SELECT 1 FROM inventory_status_definitions WHERE name=? COLLATE NOCASE AND id<>?").get(name, id)) {
      duplicate("该状态名称已经使用", "name");
    }
    const now = new Date().toISOString();
    if (editing) {
      db.prepare(`UPDATE inventory_status_definitions SET name=?,color=?,allowStockOperations=?,isActive=?,updatedAt=?,updatedBy=? WHERE id=?`)
        .run(name, color, Number(allow), Number(active), now, user.id, id);
    } else {
      db.prepare(`INSERT INTO inventory_status_definitions(id,name,color,allowStockOperations,isActive,createdBy,updatedBy,createdAt,updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(id, name, color, Number(allow), Number(active), user.id, user.id, now, now);
    }
    return definitions(user).find(row => row.id === id)!;
  });
}
