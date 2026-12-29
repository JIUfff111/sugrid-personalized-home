import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { OperationError, runOperation } from "@/lib/operation";

export type WarehouseRecord = {
  id: string; code: string; name: string; isDefault: number; status: string;
  address: string; remark: string; updatedAt: string;
};

const fields = `id, code, name, isDefault, status, COALESCE(address, '') AS address,
  COALESCE(remark, '') AS remark, updatedAt`;

export function warehouseDirectory() {
  return db.prepare<[], WarehouseRecord>(`SELECT ${fields} FROM warehouses ORDER BY isDefault DESC, name COLLATE NOCASE, id`).all();
}

function warehouse(id: string) {
  const row = db.prepare<[string], WarehouseRecord>(`SELECT ${fields} FROM warehouses WHERE id=?`).get(id);
  if (!row) throw new OperationError("仓库不存在", 404, "NOT_FOUND");
  return row;
}

function invalid(message: string): never {
  throw new OperationError(message, 400, "VALIDATION_ERROR");
}

export function assertCanDisable(id: string) {
  const stock = db.prepare(`SELECT 1 FROM inventory WHERE warehouseId=? AND deleted=0
    AND status NOT IN ('sold','returned') LIMIT 1`).get(id);
  if (stock) invalid("该仓库仍有未清设备，请先核对设备去向");
  const transfer = db.prepare(`SELECT 1 FROM transfers WHERE (sourceWarehouseId=? OR targetWarehouseId=?)
    AND status IN ('pending','approved','in_transit') LIMIT 1`).get(id, id);
  if (transfer) invalid("该仓库有未完成的调拨单，请先处理调拨");
}

function text(value: unknown) {
  if (typeof value !== "string") invalid("请检查仓库资料格式");
  return value.trim();
}

export function saveWarehouse(actorId: string, method: "POST" | "PATCH", input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("请填写仓库资料");
  const body = input as Record<string, unknown>;
  return runOperation({
    actorId, action: `warehouse:${method}`, operationId: body.operationId, payload: body,
    authorize() {
      const admin = db.prepare("SELECT 1 FROM users WHERE id=? AND role='admin' AND status='active'").get(actorId);
      if (!admin) throw new AuthError("FORBIDDEN", "仅管理员可维护仓库");
    },
  }, () => {
    const previous = method === "PATCH" ? warehouse(text(body.id)) : undefined;
    if (previous && previous.updatedAt !== body.expectedUpdatedAt) {
      throw new OperationError("仓库已被修改，请重新打开核对", 409, "REVISION_CONFLICT");
    }
    const id = previous?.id ?? `warehouse_${randomUUID()}`;
    const name = text(body.name ?? previous?.name);
    const code = text(body.code ?? previous?.code ?? "") || `WH-${randomUUID().slice(0, 8).toUpperCase()}`;
    const address = text(body.address ?? previous?.address ?? "");
    const remark = text(body.remark ?? previous?.remark ?? "");
    const status = body.status ?? previous?.status ?? "active";
    if (!name || name.length > 80) invalid("仓库名称须为 1 至 80 个字符");
    if (previous && code !== previous.code) invalid("仓库编码创建后固定");
    if (previous?.isDefault && (name !== previous.name || status !== "active")) invalid("默认总仓须保持启用，名称固定");
    if (status !== "active" && status !== "disabled" && status !== previous?.status) invalid("仓库状态无效");
    if (!previous && status !== "active") invalid("新增仓库须启用");
    if (status === "disabled") assertCanDisable(id);
    const duplicate = db.prepare(`SELECT 1 FROM warehouses WHERE id<>? AND (name=? COLLATE NOCASE OR code=? COLLATE NOCASE)`).get(id, name, code);
    if (duplicate) throw new OperationError("仓库名称或编码已存在", 409, "DUPLICATE_ENTRY");
    if (previous) {
      db.prepare(`UPDATE warehouses SET name=@name, warehouseName=@name, address=@address, remark=@remark, status=@status,
        updatedAt=MAX(strftime('%Y-%m-%d %H:%M:%f','now'), COALESCE(strftime('%Y-%m-%d %H:%M:%f',updatedAt,'+0.001 seconds'),''))
        WHERE id=@id`).run({ id, name, address, remark, status });
    } else {
      db.prepare(`INSERT INTO warehouses(id,code,name,warehouseCode,warehouseName,address,remark,status,isDefault,createdBy,createdAt,updatedAt)
        VALUES(@id,@code,@name,@code,@name,@address,@remark,'active',0,@actorId,datetime('now'),strftime('%Y-%m-%d %H:%M:%f','now'))`)
        .run({ id, code, name, address, remark, actorId });
    }
    return warehouse(id);
  });
}
