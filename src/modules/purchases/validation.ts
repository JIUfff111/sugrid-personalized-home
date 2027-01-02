import db from "@/lib/db";
import { productBrand } from "@/lib/product";
import { normalizeManualSKUOptions } from "../../../scripts/sku-catalog/manual-options.cjs";

export class PurchaseError extends Error {
  constructor(message: string, readonly details?: unknown, readonly status = 400, readonly code = "VALIDATION_ERROR") {
    super(message);
  }
}

export type Payload = Record<string, unknown>;

export function object(value: unknown): value is Payload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function rowError(index: number, field: string, message: string): never {
  throw new PurchaseError(`第 ${index + 1} 台：${message}`, { itemIndex: index, field });
}

function buyerId(value: string, actorId: string) {
  if (!value) throw new PurchaseError("请填写采购人", { field: "purchasedBy" });
  const key = value === "当前用户" ? actorId : value;
  const matches = db.prepare<{ key: string }, { id: string; priority: number }>(`
    SELECT id, CASE WHEN id = @key THEN 1 WHEN username = @key COLLATE NOCASE THEN 2 ELSE 3 END AS priority
    FROM users WHERE status = 'active' AND (id = @key OR username = @key COLLATE NOCASE OR realName = @key)
    ORDER BY priority LIMIT 2
  `).all({ key });
  if (!matches.length) throw new PurchaseError("采购人不存在或未启用", { field: "purchasedBy" });
  if (matches[1]?.priority === matches[0].priority) throw new PurchaseError("采购人重名，请填写账号", { field: "purchasedBy" });
  return matches[0].id;
}

export function purchaseHeader(body: Payload, actorId: string) {
  const warehouseId = text(body.warehouseId);
  const supplierId = text(body.supplierId);
  const purchaseDate = text(body.purchaseDate);
  const day = new Date(`${purchaseDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== purchaseDate) {
    throw new PurchaseError("请填写有效的采购日期", { field: "purchaseDate" });
  }
  if (!warehouseId || !db.prepare("SELECT 1 FROM warehouses WHERE id = ? AND status = 'active'").get(warehouseId)) {
    throw new PurchaseError("请选择启用的入库仓库", { field: "warehouseId" });
  }
  const supplier = db.prepare<[string], { supplierName: string }>(
    "SELECT supplierName FROM suppliers WHERE id = ? AND deleted = 0 AND status = 'active'",
  ).get(supplierId);
  if (!supplier) throw new PurchaseError("供应商不存在或已停用", { field: "supplierId" });
  return {
    warehouseId, purchaseDate, supplierId, supplierName: supplier.supplierName,
    purchasedBy: buyerId(text(body.purchasedBy), actorId),
    supplierOrderNo: text(body.supplierOrderNo), remark: text(body.remark) || null,
  };
}

function productType(value: string) {
  return value === "游戏本" ? "笔记本电脑" : value;
}

type Identity = { productType: string; brand: string; model: string; year: number | null };
type Sku = Identity & { id: string; isActive: number; deleted: number };

function productReference(item: Identity, raw: Payload, index: number, previous: string | null | undefined, inbound: boolean) {
  const manualSkuId = text(raw.manualSkuId) || null;
  const skuId = text(raw.skuId) || null;
  if (manualSkuId && skuId) rowError(index, "manualSkuId", "手工 SKU 和内置 SKU 只能选择一种");
  if (!manualSkuId && !skuId) {
    // Older forms sent a complete model identity without a catalogue key.
    const matched = db.prepare<Identity, { id: string }>(`
      SELECT id FROM skus WHERE deleted = 0 AND model = @model AND year IS @year AND product_brand(brand, model) = @brand
        AND (productType = @productType OR (productType = '游戏本' AND @productType = '笔记本电脑')) ORDER BY id LIMIT 1
    `).get(item);
    return { skuId: matched?.id ?? null, manualSkuId };
  }
  const key = manualSkuId ? "manualSkuId" : "skuId";
  const row = manualSkuId
    ? db.prepare<[string], Sku>("SELECT id, productType, brand, model, year, isActive, deleted FROM manual_skus WHERE id = ?").get(manualSkuId)
    : db.prepare<[string], Sku>("SELECT id, productType, brand, model, year, 1 AS isActive, deleted FROM skus WHERE id = ?").get(skuId!);
  const keepOriginal = !inbound && manualSkuId && manualSkuId === previous;
  if (!row || (!keepOriginal && (row.deleted || !row.isActive))) rowError(index, key, "SKU 已停用或不存在，请重新选择");
  const brand = productBrand(row.brand, row.model);
  const legacyAlias = manualSkuId && manualSkuId === previous && item.brand === "小米" && brand === "红米";
  if (productType(row.productType) !== item.productType || (brand !== item.brand && !legacyAlias)
    || row.model !== item.model || row.year !== item.year) {
    rowError(index, key, "SKU 与类型、品牌、型号或年份不一致，请重新选择");
  }
  return { skuId, manualSkuId, brand };
}

function numeric(value: unknown) {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  if (typeof value === "number") return value;
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
}

function purchaseLine(raw: Payload, index: number, previous: string | null | undefined, inbound: boolean) {
  const type = productType(text(raw.productType));
  const year = numeric(raw.year);
  if (!["笔记本电脑", "平板电脑", "手机", "显卡"].includes(type)) rowError(index, "productType", "请选择产品类型");
  if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2100)) rowError(index, "year", "请填写有效的年份");
  const model = text(raw.model);
  const identity = { productType: type, brand: productBrand(text(raw.brand), model), model, year };
  if (!identity.brand) rowError(index, "brand", "请填写品牌");
  if (!identity.model) rowError(index, "model", "请填写型号");
  const reference = productReference(identity, raw, index, previous, inbound);
  const cpu = text(raw.cpu), ram = text(raw.ram), storage = text(raw.storage), screen = text(raw.screen);
  const color = text(raw.color) || null, gpu = text(raw.gpu) || null;
  if (type === "手机") {
    if (!storage) rowError(index, "storage", "请填写手机容量");
    if (!color) rowError(index, "color", "请填写手机颜色");
  } else if (type === "显卡") {
    if (!gpu) rowError(index, "gpu", "请填写显卡规格");
  } else {
    if (!cpu) rowError(index, "cpu", "请填写处理器");
    if (!ram) rowError(index, "ram", "请填写内存");
    if (!storage && !reference.skuId && !reference.manualSkuId) rowError(index, "storage", "请填写硬盘或容量");
  }
  if (color && (color.length > 160 || /\p{Cc}/u.test(color))) rowError(index, "color", "颜色格式无效");
  if (raw.touchScreen != null && typeof raw.touchScreen !== "boolean") rowError(index, "touchScreen", "触屏选项无效");
  if (reference.manualSkuId) {
    const options = normalizeManualSKUOptions({
      cpuOptions: [cpu], ramOptions: [ram], gpuOptions: [gpu || ""], storageOptions: [storage],
      screenOptions: [screen], colorOptions: [color || ""],
    });
    if (options.error) rowError(index, "manualSkuId", options.error);
  }
  const sn = text(raw.sn), itemNumber = text(raw.itemNumber) || null;
  if (inbound && !sn) rowError(index, "sn", "入库前请补齐 SN");
  if (/^__draft_/i.test(sn) || sn.length > 200 || /\p{Cc}/u.test(sn)) rowError(index, "sn", "SN 格式无效");
  if (itemNumber && (itemNumber.length > 120 || /\p{Cc}/u.test(itemNumber))) rowError(index, "itemNumber", "编号最多 120 个字符，且不能换行");
  const purchasePrice = numeric(raw.purchasePrice) ?? 0;
  if (!Number.isFinite(purchasePrice) || purchasePrice < 0 || purchasePrice > Number.MAX_SAFE_INTEGER / 100) {
    rowError(index, "purchasePrice", "采购价格无效");
  }
  if (inbound && type !== "显卡" && !purchasePrice) rowError(index, "purchasePrice", "入库前请填写大于 0 的采购价格");
  return {
    ...identity, ...reference, cpu, ram, storage, screen, color, gpu, sn, itemNumber, purchasePrice,
    touchScreen: raw.touchScreen == null ? null : Number(raw.touchScreen),
    remark: text(raw.remark) || null, skuRemark: text(raw.skuRemark) || null,
  };
}

export function purchaseLines(values: unknown, existing: Map<string, string | null>, inbound: boolean) {
  if (!Array.isArray(values) || !values.length) throw new PurchaseError("至少添加一台设备", { field: "items" });
  const seen = new Set<string>();
  return values.map((raw: unknown, index) => {
    if (!object(raw)) rowError(index, "id", "设备明细无效");
    for (const field of ["id", "manualSkuId", "skuId", "sn", "itemNumber"]) {
      if (raw[field] != null && typeof raw[field] !== "string") rowError(index, field, "设备标识必须为文本");
    }
    const id = text(raw.id);
    if (id && !existing.has(id)) rowError(index, "id", "明细不存在或属于其他采购单");
    if (id && seen.has(id)) rowError(index, "id", "不能重复引用同一条明细");
    if (id) seen.add(id);
    return { id, linePosition: index, ...purchaseLine(raw, index, existing.get(id), inbound) };
  });
}

export type PurchaseLine = ReturnType<typeof purchaseLines>[number];
