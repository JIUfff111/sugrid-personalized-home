import { randomUUID } from "node:crypto";
import type { Login } from "@/lib/auth";
import db from "@/lib/db";
import { OperationError, runOperation } from "@/lib/operation";
import { conflict, invalid, missing, object, text, type Data } from "@/lib/trade";
import { nextUpdate } from "@/modules/auth/profile";
import { revokeLogins } from "@/modules/auth/sessions";
import { audit, publicRow, systemUser } from "./access";
import { protectedWrite } from "./backup";
import { record, revision } from "./read";
import { deletionBlock, references } from "./references";
import { resourceFor, type Resource, type Row } from "./resources";
import { applyRules } from "./rules";
import { duplicate, normalize } from "./values";

export function checked<T>(action: () => T) {
  try { return action(); } catch (error) {
    if (!object(error) || !text(error.code).startsWith("SQLITE_CONSTRAINT")) throw error;
    if (["SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(text(error.code))) duplicate("记录已存在或唯一字段重复");
    if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") invalid("关联记录不存在，请核对引用的主键");
    if (error.code === "SQLITE_CONSTRAINT_TRIGGER") conflict("记录已有后续业务或正在被占用");
    invalid("记录不符合数据约束，请核对字段和关联状态");
  }
}

function insert(resource: Resource, data: Row) {
  if (resource.key === "users") {
    // Pending accounts have no usable credential until an explicit reset.
    data.password = "scrypt$pending$" + randomUUID();
  }
  const fields = Object.keys(data);
  db.prepare(`INSERT INTO ${resource.key} (${fields.join(",")}) VALUES (${fields.map(() => "?").join(",")})`).run(...Object.values(data));
}

function update(resource: Resource, data: Row, before: Row) {
  const fields = Object.keys(data);
  const changes = fields.map(name => `${name}=?`);
  if (resource.key === "purchase_orders") changes.push("revision=revision+1");
  const changed = db.prepare(`UPDATE ${resource.key} SET ${changes.join(",")} WHERE id=?`).run(...Object.values(data), before.id);
  if (changed.changes !== 1) conflict("记录已发生变化，请刷新后重试");
  if (resource.key === "purchase_items") {
    db.prepare("UPDATE purchase_orders SET revision=revision+1,updatedAt=? WHERE id=?").run(nextUpdate(), before.purchaseOrderId);
  }
  if (resource.key === "users") {
    if (data.role && data.role !== "warehouse_manager") db.prepare("DELETE FROM user_warehouses WHERE userId=?").run(before.id);
    if (["role", "status", "canViewInventory", "canEditInventory"].some(key => Object.hasOwn(data, key) && data[key] !== before[key])) {
      revokeLogins(text(before.id));
    }
  }
}

function assignmentsChanged(ids: string[]) {
  for (const id of new Set(ids)) {
    const previous = db.prepare("SELECT updatedAt FROM users WHERE id=?").pluck().get(id);
    db.prepare("UPDATE users SET updatedAt=? WHERE id=?").run(nextUpdate(text(previous)), id);
    revokeLogins(id);
  }
}

export function checkManager(id: string) {
  if (db.prepare(`SELECT 1 FROM users u WHERE id=? AND role='warehouse_manager' AND status='active' AND NOT EXISTS (
    SELECT 1 FROM user_warehouses a JOIN warehouses w ON w.id=a.warehouseId WHERE a.userId=u.id AND w.status='active')`).get(id)) {
    conflict("启用的分仓管须保留至少一个启用仓库");
  }
}

export function saveRecord(resource: Resource, input: Data, before: Row | undefined, actor: string, importing: boolean, warnings: string[]) {
  if (before && (before.deleted || before.status === "deleted")) conflict("此记录已删除，无法更新");
  const data = normalize(resource, input, before, actor, importing, warnings);
  if (before && !resource.writable.some(key => Object.hasOwn(data, key) && data[key] !== before[key])) {
    if (!importing) invalid("尚未修改任何可编辑字段");
    return null;
  }
  applyRules(resource, data, before, importing, warnings);
  const id = text(before?.id ?? data.id);
  if (resource.key === "label_templates" && data.isDefault) {
    db.prepare("UPDATE label_templates SET isDefault=0,updatedAt=? WHERE id<>? AND isDefault=1 AND deleted=0").run(nextUpdate(), id);
  }
  if (before) update(resource, data, before);
  else insert(resource, data);
  if (resource.key === "user_warehouses") {
    const users = [text(before?.userId), text(data.userId)].filter(Boolean);
    assignmentsChanged(users);
    if (!importing) users.forEach(checkManager);
  }
  if (resource.key === "users" && !importing) checkManager(id);
  if (resource.key === "warehouses" && before && data.status && before.status !== data.status) {
    const accounts = db.prepare("SELECT userId FROM user_warehouses WHERE warehouseId=?").pluck().all(id).map(String);
    assignmentsChanged(accounts);
  }
  return id;
}

function currentRecord(resource: Resource, id: string, expected: unknown) {
  const before = record(resource, id);
  if (!before) missing("记录不存在");
  if (revision(before) !== expected) conflict("原记录已变化，请重新打开核对", { kind: "stale_record" });
  return before;
}

export function writeRecord(login: Login, key: string, method: "POST" | "PATCH", body: Data) {
  const user = systemUser(login);
  const resource = resourceFor(key);
  const creating = method === "POST";
  if (!resource.writable.length) conflict("该资源仅供查询");
  if (creating && !resource.creatable) conflict("请从对应业务入口创建记录");
  const action = creating ? "create" : "update";
  const input = body.data;
  if (!object(input)) invalid("请填写记录内容");
  return runOperation({ actorId: user.id, operationId: body.operationId, action: `data.${key}.${action}`, payload: body,
    authorize: () => systemUser(login) }, () => checked(() => {
    const before = creating ? undefined : currentRecord(resource, text(body.id), body.expectedRevision);
    const warnings: string[] = [];
    const id = saveRecord(resource, input, before, user.id, false, warnings);
    if (!id) invalid("请填写变更内容");
    const saved = record(resource, id)!;
    audit({ actorId: user.id, action, resource: key, recordId: id, count: 1, summary: { fields: Object.keys(input) } });
    return { id, item: publicRow(saved), revision: revision(saved), warnings };
  }));
}

function remove(resource: Resource, row: Row, actor: string) {
  const id = text(row.id);
  const now = nextUpdate(text(row.updatedAt));
  if (resource.key === "user_warehouses") {
    db.prepare("DELETE FROM user_warehouses WHERE id=?").run(id);
    assignmentsChanged([text(row.userId)]);
    checkManager(text(row.userId));
    return 1;
  }
  if (resource.key === "users") {
    db.prepare("UPDATE users SET status='deleted',deletedAt=?,deletedBy=?,updatedAt=? WHERE id=? AND isSystemAccount=0").run(now, actor, now, id);
    revokeLogins(id);
    return 1;
  }
  if (resource.key === "purchase_orders") {
    const result = db.prepare(`UPDATE purchase_orders SET deleted=1,updatedAt=?,revision=revision+1
      WHERE id=? AND revision=? AND isInbounded=0 AND deleted=0`).run(now, id, row.revision);
    if (result.changes !== 1) conflict("采购草稿已处理，请重新核对");
    return 1 + db.prepare("UPDATE purchase_items SET deleted=1 WHERE purchaseOrderId=? AND deleted=0").run(id).changes;
  }
  if (!resource.fields.includes("deleted")) conflict("此资源无法删除");
  const result = db.prepare(`UPDATE ${resource.key} SET deleted=1,updatedAt=? WHERE id=? AND deleted=0`).run(now, id);
  if (result.changes !== 1) conflict("记录已变化，请重新核对");
  return result.changes;
}

export function deleteRecord(login: Login, key: string, id: string, body: Data) {
  systemUser(login);
  const resource = resourceFor(key);
  if (!id) invalid("请指定记录");
  function verify() {
    const row = currentRecord(resource, id, body.expectedRevision);
    const links = references(resource, row);
    const message = deletionBlock(resource, row, links);
    if (message) throw new OperationError(message, 409, "CANNOT_DELETE_IN_USE", { references: links });
    return row;
  }
  return protectedWrite(login, "delete", { ...body, resource: key, id }, verify, backup => {
    const count = remove(resource, verify(), login.userId);
    audit({ actorId: login.userId, action: "delete", resource: key, recordId: id, count, summary: { backup: backup.fileName } });
    return { id, count, backup };
  });
}
