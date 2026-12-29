import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { OperationError } from "@/lib/operation";
import { date, invalid, parse, text, type Data } from "@/lib/trade";
import { nextUpdate } from "@/modules/auth/profile";
import { checkFields } from "./access";
import type { Resource, Row } from "./resources";

type Column = { name: string; type: string; notnull: number; dflt_value: string | null };
type Shape = Map<string, Column>;
const shapes = new Map<string, Shape>();

function columns(resource: Resource) {
  let shape = shapes.get(resource.key);
  if (!shape) {
    const info = db.prepare<[], Column>(`PRAGMA table_info(${resource.key})`).all();
    shape = new Map(info.filter(col => resource.fields.includes(col.name)).map(col => [col.name, col]));
    shapes.set(resource.key, shape);
  }
  return shape;
}

const binary = new Set(["deleted", "isActive", "isDefault", "isSystemAccount", "isInbounded", "canViewInventory", "canEditInventory",
  "allowStockOperations", "touchScreen", "allowSales", "allowRentals", "allowSupplierReturns", "allowTransfers"]);
const nested = new Set(["snapshot", "definitionSnapshot", "fields", "items", "beforeData", "afterData", "requestData", "details", "config"]);
const dates = new Set(["purchaseDate", "inboundDate", "soldDate", "saleDate", "rentalStartDate", "rentalEndDate", "returnDate",
  "periodStartDate", "previousEndDate", "newEndDate", "collectionDate", "occurredOn", "expectedReturnDate"]);
const authors = new Set(["createdBy", "updatedBy", "purchasedBy", "actorId", "recordedBy"]);
const optionalUsers = new Set(["receivedBy", "approvedBy", "cancelledBy", "processingBy", "closedBy", "deletedBy", "handlerUserId"]);

function scalar(column: Column, value: unknown) {
  const { name, type } = column;
  if (name.endsWith("Options")) {
    const options = value === null || value === "" ? [] : typeof value === "string" ? parse(value) : value;
    if (!Array.isArray(options) || options.some(item => typeof item !== "string")) invalid(`${name} 必须是字符串数组`);
    return JSON.stringify(options);
  }
  if (value === null) return null;
  if (type === "REAL" || type === "INTEGER") {
    if (typeof value === "string" && !value.trim()) return null;
    if (typeof value !== "number" && typeof value !== "string" && !(binary.has(name) && typeof value === "boolean")) invalid(`${name} 须为数字`);
    const number = Number(value);
    if (!Number.isFinite(number) || (type === "INTEGER" && !Number.isSafeInteger(number))) invalid(`${name} 数值无效`);
    if (binary.has(name) && number !== 0 && number !== 1) invalid(`${name} 只能是 0 或 1`);
    return number;
  }
  if (nested.has(name) && typeof value === "object") return JSON.stringify(value);
  if (typeof value !== "string") invalid(`${name} 须为文本`);
  if (value.includes("\0")) invalid(`${name} 含无效字符`);
  if (name === "id" || name.endsWith("Id")) {
    if (value.length > 250 || /\p{Cc}/u.test(value)) invalid(`${name} 格式无效`);
    return value.trim() || null;
  }
  if (dates.has(name) && value.trim()) return date(value.trim(), name);
  if (name === "itemNumber") return value.trim() || null;
  return nested.has(name) || name.endsWith("At") ? value : value.trim();
}

export function duplicate(message: string): never {
  throw new OperationError(message, 409, "DUPLICATE_ENTRY");
}

export function normalize(resource: Resource, input: Data, current: Row | undefined, actor: string, importing: boolean, warnings: string[]) {
  const shape = columns(resource);
  const allowed = importing ? resource.fields : current ? resource.writable : ["id", ...resource.required, ...resource.writable];
  checkFields(input, allowed);
  const row: Row = {};
  for (const [name, raw] of Object.entries(input)) {
    const col = shape.get(name);
    if (!col) invalid(`未知字段 ${name}`);
    const value = scalar(col, raw);
    if (current && !resource.writable.includes(name)) {
      if (name !== "id" && value !== current[name]) {
        if (name === "isSystemAccount" || name === "username" || name === "deleted") invalid(`不能通过导入修改 ${name}`);
        warnings.push(`${name} 为受保护字段，保留原值`);
      }
      continue;
    }
    row[name] = value;
  }
  const now = nextUpdate(text(current?.updatedAt));
  if (!current) {
    if (resource.key === "rental_order_settlements" && !row.id) invalid("收款约定须指定租赁主单 id");
    row.id ||= randomUUID();
    if (shape.has("createdAt")) row.createdAt ||= now;
    if (resource.key === "after_sale_records") row.issueType ??= "";
    if (resource.key === "purchase_orders") row.supplierOrderNo ??= "";
    if (["purchase_items", "inventory"].includes(resource.key)) {
      for (const name of ["cpu", "ram", "screen", "storage"]) row[name] ??= "";
    }
    for (const name of shape.keys()) {
      if (!authors.has(name) && !optionalUsers.has(name)) continue;
      if (!row[name] && optionalUsers.has(name)) { if (row[name] === "") row[name] = null; continue; }
      if (row[name] && db.prepare("SELECT 1 FROM users WHERE id=?").get(row[name])) continue;
      if (importing && row[name]) warnings.push(`${name} 缺少对应账号，${authors.has(name) ? "已使用当前操作人" : "已留空"}`);
      row[name] = authors.has(name) ? actor : null;
    }
  }
  if (shape.has("updatedAt")) row.updatedAt = current ? now : row.updatedAt || now;
  if (current && shape.has("updatedBy")) row.updatedBy = actor;
  for (const key of resource.required) {
    const value = Object.hasOwn(row, key) ? row[key] : current?.[key];
    if (value == null || value === "") invalid(`缺少必填字段 ${key}`);
  }
  for (const col of shape.values()) {
    if (!col.notnull || current && !Object.hasOwn(row, col.name)) continue;
    if (row[col.name] === null || row[col.name] === undefined && col.dflt_value === null) invalid(`缺少必填字段 ${col.name}`);
  }
  return row;
}

export function checkUnique(resource: Resource, row: Row) {
  for (const field of resource.unique) {
    const value = row[field];
    if (!value) continue;
    const live = resource.key === "inventory";
    if (live && row.deleted) continue;
    const other = db.prepare(`SELECT id FROM ${resource.key} WHERE trim(${field})=? COLLATE NOCASE AND id<>? ${live ? "AND deleted=0" : ""} LIMIT 1`)
      .get(value, row.id);
    if (other) duplicate(`${resource.label}的 ${field} 已存在`);
  }
}

// Some legacy columns predate SQLite foreign keys. Validate both generations
// using the same in-transaction view of the rows already accepted in the file.
const parents: Record<string, string> = {
  userId: "users", warehouseId: "warehouses", sourceWarehouseId: "warehouses", targetWarehouseId: "warehouses",
  fromWarehouseId: "warehouses", toWarehouseId: "warehouses", supplierId: "suppliers", purchaseOrderId: "purchase_orders",
  purchaseItemId: "purchase_items", skuId: "skus", manualSkuId: "manual_skus", inventoryId: "inventory",
  originalInventoryId: "inventory", replacementInventoryId: "inventory", reservedReplacementId: "inventory",
  saleRecordId: "sales_records", salesRecordId: "sales_records", rentalOrderId: "rental_orders", rentalRecordId: "rental_records",
  afterSaleId: "after_sale_records", afterSaleRecordId: "after_sale_records", transferId: "transfers", returnId: "return_orders",
  returnOrderId: "return_orders", definitionId: "inventory_status_definitions", reversesEntryId: "rental_settlement_entries",
};

export function checkParents(resource: Resource, row: Row) {
  for (const [column, value] of Object.entries(row)) {
    const table = parents[column];
    if (!value || !table || resource.key === "inventory" && column === "rentalRecordId") continue;
    if (!db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(value)) invalid(`${column} 对应的记录不存在`);
  }
}
