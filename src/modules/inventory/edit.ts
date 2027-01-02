import { randomUUID } from "node:crypto";
import { assertWarehouseAccess, AuthError, warehouseScope, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { productBrand } from "@/lib/product";
import { inventoryBrand } from "@/modules/catalog/brand";
import { commit, conflict, duplicate, invalid, note, notFound, object, text, type Payload } from "./action-support";
import type { EditFields, EditReceipt, InventoryEditData } from "./action-types";
import { blockedReason, inspect, type Inspection } from "./inspection";

const reservedFields: (keyof EditFields)[] = ["sn", "productType", "brand", "model", "year", "cpu", "ram", "gpu", "storage", "screen", "touchScreen"];
const allFields: (keyof EditFields)[] = [...reservedFields, "itemNumber", "color", "purchasePrice", "remark"];

function lookup(user: SessionUser, id: string) {
  if (!id) invalid("请选择设备", "inventoryId");
  const entry = inspect(user, [id]).get(id);
  if (!entry) notFound("未找到授权范围内的设备");
  assertWarehouseAccess(user, entry.row.warehouseId);
  return entry;
}

function fieldsFor({ row }: Inspection): EditFields {
  return {
    sn: row.sn, itemNumber: row.itemNumber ?? "", productType: row.productType, brand: row.brand, model: row.model,
    year: row.year, cpu: row.cpu, ram: row.ram, gpu: row.gpu ?? "", storage: row.storage, screen: row.screen,
    color: row.color ?? "", touchScreen: row.touchScreen == null ? null : !!row.touchScreen,
    purchasePrice: row.purchasePrice, remark: row.remark ?? "",
  };
}

function brands(user: SessionUser) {
  const scope = warehouseScope(user, null, "i");
  const rows = db.prepare<string[], { brand: string }>(`
    SELECT product_brand(brand, model) AS brand FROM skus WHERE deleted=0
    UNION SELECT product_brand(brand, model) FROM manual_skus WHERE deleted=0 AND isActive=1
    UNION SELECT ${inventoryBrand} FROM inventory i WHERE i.deleted=0 AND ${scope.sql} ORDER BY brand COLLATE NOCASE
  `).all(...scope.params);
  return rows.map(row => row.brand).filter(Boolean);
}

function historyFields(raw: string): Partial<EditFields> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return {}; }
  if (!object(value)) return {};
  const visible = allFields.filter(key => Object.hasOwn(value, key));
  return Object.fromEntries(visible.map(key => [key, key === "touchScreen" && value[key] != null ? !!value[key] : value[key]]));
}

function assetBlock(user: SessionUser, entry: Inspection) {
  if (user.role !== "admin" || (!user.isSystemAccount && !user.canEditInventory)) return "需要管理员及库存编辑权限";
  return blockedReason(entry) || (entry.row.status !== "in_stock" || entry.row.place !== "current_stock" ? "仅普通在库设备可以变更资产" : "");
}

function locked({ row }: Inspection) {
  return row.exchangeNo != null || row.activeTransferId ? reservedFields : [];
}

export function readEdit(user: SessionUser, inventoryId: string): InventoryEditData {
  const entry = lookup(user, inventoryId);
  const canEdit = user.role !== "viewer" && (user.isSystemAccount || user.canEditInventory);
  const assetBlockedReason = assetBlock(user, entry);
  type Log = { id: string; actorName: string; createdAt: string; beforeData: string; afterData: string };
  const logs = db.prepare<[string], Log>(`SELECT l.id, COALESCE(NULLIF(u.realName,''),u.username,'') AS actorName,
      COALESCE(datetime(l.createdAt,'+8 hours'),l.createdAt) AS createdAt, l.beforeData, l.afterData
    FROM inventory_edit_logs l LEFT JOIN users u ON u.id=l.actorId WHERE l.inventoryId=? ORDER BY l.rowid DESC LIMIT 50`).all(inventoryId);
  const fields = fieldsFor(entry);
  fields.brand = entry.row.displayBrand;
  return {
    inventoryId, revision: entry.revision, fields, brands: canEdit ? brands(user) : [],
    canEdit, canChangeAsset: !assetBlockedReason, assetBlockedReason, lockedFields: canEdit ? locked(entry) : [],
    history: logs.map(log => ({ ...log, beforeData: historyFields(log.beforeData), afterData: historyFields(log.afterData) })),
  };
}

function normalized(user: SessionUser, before: EditFields, changes: unknown, displayBrand: string) {
  if (!object(changes) || !Object.keys(changes).length) invalid("请填写更正资料", "fields");
  const next = { ...before };
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(before, key)) invalid("资料含不可更正的字段", key);
    const field = key as keyof EditFields;
    if (value === before[field]) continue;
    if (field === "year") {
      if (value !== null && (typeof value !== "number" || !Number.isInteger(value) || value < 1900 || value > 2100)) invalid("请填写有效年份", field);
      next.year = value;
    } else if (field === "touchScreen") {
      if (value !== null && typeof value !== "boolean") invalid("触屏选项无效", field);
      next.touchScreen = value;
    } else if (field === "purchasePrice") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1e9) invalid("采购价须在 0 至 10 亿元之间", field);
      next.purchasePrice = value;
    } else if (field === "remark") {
      next.remark = note(value, "备注");
    } else {
      const limit = field === "sn" || field === "itemNumber" ? 120 : 160;
      if (typeof value !== "string" || value.trim().length > limit || /\p{Cc}/u.test(value.trim())) invalid(`请输入 ${limit} 字以内的单行文本`, field);
      next[field] = value.trim();
    }
  }
  if (!next.sn || /^__draft_/i.test(next.sn)) invalid("请输入有效的设备 SN", "sn");
  if (!next.brand || !next.model) invalid("品牌和型号不能为空", next.brand ? "model" : "brand");
  if (next.productType !== before.productType && !["笔记本电脑", "平板电脑", "手机", "显卡"].includes(next.productType)) invalid("请选择有效的产品类型", "productType");
  if (Object.hasOwn(changes, "brand") || next.model !== before.model) {
    const requested = Object.hasOwn(changes, "brand") ? next.brand : displayBrand;
    const name = productBrand(requested, next.model);
    if (productBrand(requested, "") === "小米" && name === "红米" && Object.hasOwn(changes, "brand")) {
      invalid("型号已标明红米，请核对品牌和型号", "brand");
    }
    const brand = brands(user).find(value => value.toLowerCase() === name.toLowerCase());
    if (!brand) invalid("请从已有品牌中选择", "brand");
    next.brand = brand === displayBrand && next.model === before.model ? before.brand : brand;
  }
  if (next.productType === "手机" && (next.productType !== before.productType || next.storage !== before.storage || next.color !== before.color)) {
    if (!next.storage || !next.color) invalid("请填写手机容量和颜色", next.storage ? "color" : "storage");
  }
  return next;
}

function correct(user: SessionUser, entry: Inspection, body: Payload) {
  const { row } = entry;
  if (body.expectedSn !== row.sn) conflict("原 SN 已变化，请重新核对");
  const before = fieldsFor(entry);
  const after = normalized(user, before, body.fields, row.displayBrand);
  if (locked(entry).some(field => before[field] !== after[field])) conflict("设备已被调拨或换货预留，无法更正机型、SN 或配置");
  if (allFields.every(field => before[field] === after[field])) return false;
  if (before.sn !== after.sn && db.prepare(`SELECT id FROM inventory WHERE deleted=0 AND id<>? AND lower(trim(sn))=lower(?)
    UNION ALL SELECT pi.id FROM purchase_items pi JOIN purchase_orders po ON po.id=pi.purchaseOrderId
      WHERE pi.deleted=0 AND po.deleted=0 AND po.isInbounded=0 AND lower(trim(pi.sn))=lower(?) LIMIT 1`)
    .get(row.id, after.sn, after.sn)) duplicate("SN 已被其他设备或采购草稿使用", "sn");
  if (after.itemNumber !== before.itemNumber) {
    if (after.itemNumber && db.prepare(`SELECT id FROM inventory WHERE deleted=0 AND id<>? AND lower(trim(itemNumber))=lower(?)
      UNION ALL SELECT id FROM purchase_items WHERE id<>? AND lower(trim(itemNumber))=lower(?) LIMIT 1`)
      .get(row.id, after.itemNumber, row.purchaseItemId, after.itemNumber)) duplicate("编号已在采购历史或库存中使用", "itemNumber");
    const line = db.prepare("UPDATE purchase_items SET itemNumber=? WHERE id=?").run(after.itemNumber || null, row.purchaseItemId);
    if (line.changes !== 1) conflict("采购明细已变化，请核对设备来源");
  }
  const now = new Date().toISOString();
  const updated = db.prepare(`UPDATE inventory SET sn=@sn,itemNumber=@itemNumber,productType=@productType,brand=@brand,
    model=@model,year=@year,cpu=@cpu,ram=@ram,gpu=@gpu,storage=@storage,screen=@screen,color=@color,touchScreen=@touchScreen,
    purchasePrice=@purchasePrice,remark=@remark,updatedAt=@now WHERE id=@id AND sn=@expected AND deleted=0`)
    .run({ ...after, itemNumber: after.itemNumber || null, touchScreen: after.touchScreen == null ? null : Number(after.touchScreen),
      gpu: after.gpu === before.gpu ? row.gpu : after.gpu || null, color: after.color || null, remark: after.remark || null,
      now, id: row.id, expected: row.sn });
  if (updated.changes !== 1) conflict("设备资料已变化，请重新读取");
  db.prepare("INSERT INTO inventory_edit_logs(id,inventoryId,actorId,beforeData,afterData,createdAt) VALUES (?,?,?,?,?,?)")
    .run(randomUUID(), row.id, user.id, JSON.stringify(before), JSON.stringify(after), now);
  return true;
}

function changeConfiguration(user: SessionUser, entry: Inspection, body: Payload) {
  const reason = assetBlock(user, entry);
  if (reason) conflict(reason);
  const { row } = entry;
  if (row.ram !== body.expectedRam || row.storage !== body.expectedStorage) conflict("原配置已变化，请重新核对");
  const before = { ram: row.ram, storage: row.storage };
  const after = { ...before };
  const lines: string[] = [];
  for (const field of ["ram", "storage"] as const) {
    if (body[field] === undefined) continue;
    const value = text(body[field]);
    if (!value || value.length > 64 || /\p{Cc}/u.test(value)) invalid("配置须为 1 至 64 字的单行文本", field);
    if (before[field] === value) continue;
    after[field] = value;
    lines.push(`${field === "ram" ? "内存" : "硬盘"} ${before[field]} → ${value}`);
  }
  if (!lines.length) invalid("请选择实际变更的内存或硬盘");
  const now = new Date().toISOString();
  const updated = db.prepare(`UPDATE inventory SET ram=?,storage=?,updatedAt=? WHERE id=? AND ram=? AND storage=?
    AND status='in_stock' AND deleted=0`).run(after.ram, after.storage, now, row.id, before.ram, before.storage);
  if (updated.changes !== 1) conflict("设备配置或状态已变化");
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId,
    actorId,note,statusFrom,statusTo,snapshot,createdAt) VALUES (?,?,?,'asset_change','inventory',?,?,?,'in_stock','in_stock',?,?)`)
    .run(randomUUID(), row.id, row.warehouseId, row.id, user.id, lines.join(" · "), JSON.stringify({ before, after }), now);
  return true;
}

export function saveEdit(user: SessionUser, body: Payload, mode: "edit" | "asset"): EditReceipt {
  const inventoryId = text(body.inventoryId);
  if (!inventoryId) invalid("请选择设备", "inventoryId");
  return commit(user, mode, `inventory:${mode}`, body, () => {
    const entry = lookup(user, inventoryId);
    if (entry.revision !== body.expectedRevision) conflict("设备资料或占用已变化，请重新核对");
    const changed = mode === "asset" ? changeConfiguration(user, entry, body) : correct(user, entry, body);
    return { inventoryId, changed, revision: changed ? lookup(user, inventoryId).revision : entry.revision };
  }, current => {
    const row = db.prepare<[string], { warehouseId: string }>("SELECT warehouseId FROM inventory WHERE id=? AND deleted=0").get(inventoryId);
    if (!row) throw new AuthError("FORBIDDEN", "设备不存在或已不在授权范围内");
    assertWarehouseAccess(current, row.warehouseId);
  });
}
