import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { productBrand } from "@/lib/product";
import { normalizeManualSKUOptions } from "../../../scripts/sku-catalog/manual-options.cjs";
import { manualModel } from "./read";

export class CatalogError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

type Input = Record<string, unknown>;

function text(value: unknown, label: string, max: number, optional = false) {
  if (value == null && optional) return "";
  if (typeof value !== "string" || /\p{Cc}/u.test(value)) throw new CatalogError(`请检查${label}`);
  const result = value.trim().replace(/\s+/g, " ");
  if (!optional && !result) throw new CatalogError(`请填写${label}`);
  if (result.length > max) throw new CatalogError(`${label}不能超过 ${max} 个字符`);
  return result;
}

export function normalizeSupplier(input: Input, exceptId = "") {
  const name = text(input.name, "供应商名称", 160);
  const contact = text(input.contact, "联系人", 80, true);
  const phone = text(input.phone, "联系电话", 60, true);
  const address = text(input.address, "地址", 500, true);
  const remark = input.remark ?? "";
  if (typeof remark !== "string" || remark.length > 2000) throw new CatalogError("备注须为 2000 字以内的文本");
  const existing = db.prepare<[string, string], { status: string; deleted: number }>(
    "SELECT status, deleted FROM suppliers WHERE trim(supplierName) = ? COLLATE NOCASE AND id <> ?",
  ).get(name, exceptId);
  if (existing?.deleted) throw new CatalogError("同名供应商已有删除记录，请使用其他名称", 409);
  if (existing) throw new CatalogError(existing.status === "active" ? "供应商已存在，请从列表选择" : "同名供应商已停用", 409);
  return { name, contact, phone, address, remark: remark.trim() };
}

function addSupplier(input: Input, actor: string) {
  const supplier = normalizeSupplier(input);
  const id = `sup_${randomUUID()}`;
  db.prepare(`INSERT INTO suppliers(id, supplierName, contactPerson, contactPhone, address, remark, createdBy)
    VALUES (@id, @name, @contact, @phone, @address, @remark, @actor)`).run({ ...supplier, id, actor });
  return { id, name: supplier.name };
}

export function normalizeManualModel(input: Input, exceptId = "") {
  const productType = text(input.productType, "产品类型", 20);
  if (!["笔记本电脑", "平板电脑", "手机", "显卡"].includes(productType)) throw new CatalogError("请选择有效的产品类型");
  const rawBrand = text(input.brand, "品牌", 80);
  let model = text(input.model, "型号", 160);
  let year: number | null = null;
  if (input.year != null && input.year !== "") {
    if (!["number", "string"].includes(typeof input.year) || !/^\d{4}$/.test(String(input.year))) throw new CatalogError("请填写四位年份");
    year = Number(input.year);
    if (year < 1900 || year > 2100) throw new CatalogError("年份须在 1900 至 2100 之间");
  }
  const suffix = model.match(/(?:^|\s+|[（(\[])(19\d{2}|20\d{2}|2100)(?:年|款)?[）)\]]?$/);
  if (suffix && (!year || year === Number(suffix[1]))) {
    year = Number(suffix[1]);
    model = model.slice(0, suffix.index).trim();
  }
  if (!model || /^(19\d{2}|20\d{2}|2100)(年|款)?$/.test(model)) throw new CatalogError("型号不能只填写年份");
  const brand = productBrand(rawBrand, model);
  const existing = db.prepare<[string, string, string, number | null, string], { isActive: number }>(`
    SELECT isActive FROM manual_skus WHERE deleted = 0 AND productType = ? AND product_brand(brand, model) = ? COLLATE NOCASE
      AND trim(model) = ? COLLATE NOCASE AND COALESCE(year,0) = COALESCE(?,0) AND id <> ?`).get(productType, brand, model, year, exceptId);
  if (existing) throw new CatalogError(existing.isActive ? "手工型号已存在，请从目录选择" : "同款手工型号已停用", 409);
  const options = normalizeManualSKUOptions(input);
  if (!options.value) throw new CatalogError(options.error || "请检查型号配置选项");
  const fields = options.value as Record<"cpuOptions" | "ramOptions" | "gpuOptions" | "storageOptions" | "screenOptions" | "colorOptions", string[]>;
  return { productType, brand, model, year, ...fields };
}

function addModel(input: Input, actor: string) {
  const { productType, brand, model, year, ...options } = normalizeManualModel(input);
  const id = `msku_${randomUUID()}`;
  const data = Object.fromEntries(Object.entries(options).map(([key, values]) => [key, JSON.stringify(values)]));
  db.prepare(`INSERT INTO manual_skus(id,productType,brand,model,year,createdBy,updatedBy,
      cpuOptions,ramOptions,gpuOptions,storageOptions,screenOptions,colorOptions)
    VALUES (@id,@productType,@brand,@model,@year,@actor,@actor,
      @cpuOptions,@ramOptions,@gpuOptions,@storageOptions,@screenOptions,@colorOptions)`)
    .run({ id, productType, brand, model, year, actor, ...data });
  return manualModel(id);
}

export function requireCatalogAdmin(actor: string) {
  if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(actor)) {
    throw new AuthError("FORBIDDEN", "当前账号无法维护采购资料");
  }
}

export function createCatalogItem(body: unknown, actor: string) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new CatalogError("请检查提交资料");
  const input = body as Input;
  return db.transaction(() => {
    requireCatalogAdmin(actor);
    if (input.kind === "supplier") return addSupplier(input, actor);
    if (input.kind === "manual") return addModel(input, actor);
    throw new CatalogError("请选择供应商或手工型号");
  }).immediate();
}
