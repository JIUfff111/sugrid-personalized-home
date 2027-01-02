import { createHash } from "node:crypto";
import db from "@/lib/db";
import { normalizeManualSKUOptions, parseManualSKUOptions } from "../../../scripts/sku-catalog/manual-options.cjs";
import { CatalogError, createCatalogItem, normalizeManualModel, normalizeSupplier, requireCatalogAdmin } from "./create";

export type CatalogKind = "supplier" | "manual";
type Supplier = ReturnType<typeof normalizeSupplier>;
type Model = ReturnType<typeof normalizeManualModel>;
type Identity = Pick<Model, "productType" | "brand" | "model" | "year">;
type StoredOptions = Record<Exclude<keyof Model, keyof Identity>, string>;
type RecordInfo = { id: string; status: "active" | "inactive"; updatedAt: string };
type SupplierRow = RecordInfo & Supplier & { kind: "supplier"; orderCount: number };
type ModelRow = RecordInfo & Identity & StoredOptions & { kind: "manual"; used: number };
export type CatalogRecord = (SupplierRow | (RecordInfo & Model & { kind: "manual"; referenced: boolean })) & { revision: string };

export class CatalogConflict extends CatalogError {
  constructor(readonly code: string, message: string) { super(message, 409); }
}

const directories = {
  supplier: {
    table: "suppliers", status: "status", sort: "supplierName COLLATE NOCASE, id",
    searchable: "supplierName || ' ' || coalesce(contactPerson,'') || ' ' || coalesce(contactPhone,'') || ' ' || coalesce(address,'')",
    columns: `supplierName AS name, coalesce(contactPerson,'') AS contact, coalesce(contactPhone,'') AS phone,
      coalesce(address,'') AS address, coalesce(remark,'') AS remark,
      (SELECT count(*) FROM purchase_orders WHERE supplierId = suppliers.id AND deleted = 0) AS orderCount`,
  },
  manual: {
    table: "manual_skus", status: "CASE WHEN isActive = 1 THEN 'active' ELSE 'inactive' END",
    sort: "product_brand(brand, model) COLLATE NOCASE, model COLLATE NOCASE, year DESC, id",
    searchable: "productType || ' ' || product_brand(brand, model) || ' ' || model || ' ' || coalesce(year,'')",
    // Even a removed line can be part of a historical receipt. Preserve its original identity.
    columns: `productType, brand, model, year, cpuOptions, ramOptions, gpuOptions, storageOptions, screenOptions, colorOptions,
      (EXISTS(SELECT 1 FROM purchase_items WHERE manualSkuId = manual_skus.id)
       OR EXISTS(SELECT 1 FROM inventory WHERE manualSkuId = manual_skus.id)) AS used`,
  },
};

function selectRows(kind: CatalogKind) {
  const { table, columns, status } = directories[kind];
  return `SELECT '${kind}' AS kind, id, ${status} AS status, updatedAt, ${columns} FROM ${table} WHERE deleted = 0`;
}

function record(row: SupplierRow | ModelRow): CatalogRecord {
  // Legacy timestamps only have second precision. Include field contents so concurrent
  // edits and option merges from a purchase are detected even within the same second.
  const revision = createHash("sha256").update(JSON.stringify(row)).digest("hex");
  if (row.kind === "supplier") return { ...row, revision };
  const { used, ...details } = row;
  return {
    ...details, revision, referenced: !!used,
    cpuOptions: parseManualSKUOptions(row.cpuOptions), ramOptions: parseManualSKUOptions(row.ramOptions),
    gpuOptions: parseManualSKUOptions(row.gpuOptions), storageOptions: parseManualSKUOptions(row.storageOptions),
    screenOptions: parseManualSKUOptions(row.screenOptions), colorOptions: parseManualSKUOptions(row.colorOptions),
  };
}

export function catalogRecord(kind: CatalogKind, id: string) {
  if (!id.trim()) throw new CatalogError("请选择要查看的资料");
  const row = db.prepare<[string], SupplierRow | ModelRow>(`${selectRows(kind)} AND id = ?`).get(id);
  if (!row) throw new CatalogError("资料不存在或已删除，请刷新目录", 404);
  return record(row);
}

function positiveNumber(value: string | null, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

export function listCatalog(kind: CatalogKind, params: URLSearchParams) {
  const { table, status, searchable, sort } = directories[kind];
  const filter = params.get("status") || "all";
  const search = params.get("search")?.trim() || "";
  const productType = params.get("productType");
  const pageSize = Math.min(positiveNumber(params.get("pageSize"), 20), 100);
  if (!["active", "inactive", "all"].includes(filter)) throw new CatalogError("请选择有效的启用状态");
  const values: string[] = [];
  let conditions = "";
  if (filter !== "all") {
    conditions += ` AND ${status} = ?`;
    values.push(filter);
  }
  if (kind === "manual" && productType) {
    conditions += " AND productType = ?";
    values.push(productType);
  }
  if (search) {
    conditions += ` AND instr(lower(${searchable}), lower(?)) > 0`;
    values.push(search);
  }
  return db.transaction(() => {
    const { total } = db.prepare<string[], { total: number }>(`SELECT count(*) AS total FROM ${table} WHERE deleted = 0${conditions}`).get(...values)!;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(positiveNumber(params.get("page"), 1), totalPages);
    const items = db.prepare<(string | number)[], SupplierRow | ModelRow>(`
      ${selectRows(kind)}${conditions} ORDER BY ${sort} LIMIT ? OFFSET ?
    `).all(...values, pageSize, (page - 1) * pageSize).map(record);
    return { items, total, page, pageSize, totalPages };
  })();
}

export type CatalogList = ReturnType<typeof listCatalog>;

function remove(item: CatalogRecord, actor: string) {
  if (item.kind === "supplier") {
    if (item.orderCount) throw new CatalogConflict("CANNOT_DELETE_IN_USE", `已关联 ${item.orderCount} 张采购单，请改为停用供应商`);
    db.prepare("UPDATE suppliers SET deleted = 1, updatedAt = datetime('now','localtime') WHERE id = ?").run(item.id);
    return { id: item.id, retainedForHistory: false };
  }
  db.prepare(`UPDATE manual_skus SET deleted = ?, isActive = 0, updatedBy = ?, updatedAt = datetime('now','localtime')
    WHERE id = ?`).run(item.referenced ? 0 : 1, actor, item.id);
  return { id: item.id, retainedForHistory: item.referenced };
}

function modelChanges(item: Extract<CatalogRecord, { kind: "manual" }>, input: Record<string, unknown>): Model {
  const next = { ...item, ...input };
  if (!item.referenced) return normalizeManualModel(next, item.id);
  const { productType, brand, model, year } = item;
  // Historical names can predate today's brand aliases and model/year parsing.
  // Editing a referenced model must preserve the identity exactly as recorded.
  if (next.productType !== productType || next.brand !== brand || next.model !== model || String(next.year ?? "") !== String(year ?? "")) {
    throw new CatalogConflict("IDENTITY_LOCKED", "已有采购或库存记录，仅可调整规格选项和启用状态");
  }
  const options = normalizeManualSKUOptions(next);
  if (!options.value) throw new CatalogError(options.error || "请检查型号配置选项");
  return { productType, brand, model, year, ...options.value as Omit<Model, keyof Identity> };
}

function update(item: CatalogRecord, input: Record<string, unknown>, actor: string) {
  const status = Object.hasOwn(input, "status") ? input.status : item.status;
  if (status !== "active" && status !== "inactive") throw new CatalogError("请选择有效的启用状态");
  const onlyStatus = Object.keys(input).every(key => ["id", "expectedRevision", "status"].includes(key));
  if (onlyStatus) {
    if (!input.status) throw new CatalogError("请填写需要修改的资料");
    if (item.kind === "supplier") {
      db.prepare("UPDATE suppliers SET status = ?, updatedAt = datetime('now','localtime') WHERE id = ?").run(status, item.id);
    } else {
      db.prepare("UPDATE manual_skus SET isActive = ?, updatedBy = ?, updatedAt = datetime('now','localtime') WHERE id = ?")
        .run(Number(status === "active"), actor, item.id);
    }
    return;
  }
  if (item.kind === "supplier") {
    const fields = normalizeSupplier({ ...item, ...input }, item.id);
    db.prepare(`UPDATE suppliers SET supplierName = @name, contactPerson = @contact, contactPhone = @phone,
      address = @address, remark = @remark, status = @status, updatedAt = datetime('now','localtime') WHERE id = @id`)
      .run({ ...fields, status, id: item.id });
    return;
  }
  const { productType, brand, model, year, ...options } = modelChanges(item, input);
  const stored = Object.fromEntries(Object.entries(options).map(([key, values]) => [key, JSON.stringify(values)]));
  db.prepare(`UPDATE manual_skus SET productType = @productType, brand = @brand, model = @model, year = @year,
    cpuOptions = @cpuOptions, ramOptions = @ramOptions, gpuOptions = @gpuOptions, storageOptions = @storageOptions,
    screenOptions = @screenOptions, colorOptions = @colorOptions, isActive = @isActive, updatedBy = @actor,
    updatedAt = datetime('now','localtime') WHERE id = @id`)
    .run({ ...stored, id: item.id, productType, brand, model, year, actor, isActive: Number(status === "active") });
}

export function writeCatalog(kind: CatalogKind, method: "POST" | "PATCH" | "DELETE", body: unknown, actor: string) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CatalogError("请检查提交资料");
  const input = body as Record<string, unknown>;
  return db.transaction(() => {
    if (method === "POST") {
      const created = createCatalogItem({ ...input, kind }, actor);
      return { item: catalogRecord(kind, created.id) };
    }
    requireCatalogAdmin(actor);
    if (typeof input.id !== "string" || !input.expectedRevision) throw new CatalogError("缺少资料标识或版本，请重新读取");
    const item = catalogRecord(kind, input.id);
    if (input.expectedRevision !== item.revision) throw new CatalogConflict("VERSION_CONFLICT", "资料或引用已变化，请重新读取后核对");
    if (method === "DELETE") return remove(item, actor);
    update(item, input, actor);
    return { item: catalogRecord(kind, item.id) };
  }).immediate();
}
