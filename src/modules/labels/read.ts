import JsBarcode from "jsbarcode";
import { assertInventoryView, AuthError, warehouseScope, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { fieldKeys, resolveTemplates, type LabelKey, type LabelTemplate, type TemplateRow } from "./templates";

export class LabelError extends Error {
  constructor(message: string, readonly status = 400, readonly options?: ReturnType<typeof resolveTemplates>["options"]) {
    super(message);
  }
}

type Machine = {
  id: string; sn: string; itemNumber: string | null; brand: string; model: string; year: number | null;
  cpu: string; ram: string; gpu: string | null; storage: string; screen: string; color: string | null;
  touchScreen: number | null; purchasePrice: number; supplierName: string; inboundDate: string;
};

export type LabelItem = {
  id: string;
  values: Partial<Record<LabelKey, string>>;
  barcodes: Partial<Record<LabelKey, string>>;
};

function inventoryIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) throw new LabelError("请选择要打印的设备");
  if (value.some(id => typeof id !== "string" || !id.trim())) throw new LabelError("设备信息不全，请重新核对后打印");
  return [...new Set<string>(value)];
}

function machines(user: SessionUser, ids: string[]) {
  const scope = warehouseScope(user, null, "i");
  const rows = db.prepare<string[], Machine>(`
    SELECT i.id, i.sn, i.itemNumber, i.brand, i.model, i.year, i.cpu, i.ram, i.gpu, i.storage, i.screen,
      i.color, i.touchScreen, i.purchasePrice, i.supplierName, i.inboundDate
    FROM json_each(?) selected JOIN inventory i ON i.id = selected.value
    WHERE i.deleted = 0 AND ${scope.sql} ORDER BY selected.key
  `).all(JSON.stringify(ids), ...scope.params);
  if (rows.length !== ids.length) throw new LabelError("部分设备已不存在或超出可查看范围，请重新选择整批设备", 404);
  return rows;
}

const prices = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function fieldValues(row: Machine): Record<LabelKey, string> {
  const model = row.model.toLowerCase().startsWith(row.brand.toLowerCase()) ? row.model : `${row.brand} ${row.model}`.trim();
  const config = [row.cpu, row.ram, row.gpu, row.storage, row.color && `颜色 ${row.color}`, row.screen, row.touchScreen && "触屏"];
  return {
    product: row.year && !model.includes(String(row.year)) ? `${model} ${row.year}` : model,
    config: config.filter(Boolean).join(" · ") || "配置未补充",
    sn: row.sn, itemNumber: row.itemNumber ?? "", supplier: row.supplierName || "—",
    purchasePrice: `¥${prices.format(row.purchasePrice)}`,
    inboundDate: row.inboundDate.replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, "$1/$2/$3"),
  };
}

function encode(value: string, index: number, key: LabelKey) {
  try {
    if (!value || /[^\x00-\x7f]/.test(value)) throw new Error();
    const symbol: { encodings?: Array<{ data: string }> } = {};
    JsBarcode(symbol, value, { format: "CODE128", displayValue: false });
    const bars = symbol.encodings?.map(part => part.data).join("");
    if (!bars || !/^[01]+$/.test(bars)) throw new Error();
    return bars;
  } catch {
    throw new LabelError(`第 ${index + 1} 台设备的${key === "sn" ? " SN " : "标签字段"}无法生成 CODE128 条码，请核对后重试`, 422);
  }
}

function labels(rows: Machine[], template: LabelTemplate) {
  const visible = new Set(template.fields.filter(field => field.visible).map(field => field.key));
  const encoded = new Set<LabelKey>();
  for (const element of template.elements) {
    if (element.type === "barcode") {
      encoded.add(element.key);
      visible.add(element.key);
    }
  }
  return rows.map((row, index) => {
    const source = fieldValues(row);
    const item: LabelItem = { id: row.id, values: {}, barcodes: {} };
    for (const key of visible) item.values[key] = source[key];
    for (const key of encoded) {
      if (key === "itemNumber" && !source[key]) continue;
      item.barcodes[key] = encode(source[key], index, key);
    }
    if (!Object.values(item.values).some(value => value.trim())) throw new LabelError(`第 ${index + 1} 张标签没有可打印的内容，请更换模板`, 422);
    return item;
  });
}

export function templateRows() {
  return db.prepare<[], TemplateRow>(`
    SELECT id, templateName AS name, width, height, orientation, fields, isDefault, updatedAt
    FROM label_templates WHERE deleted = 0 AND templateType = 'inventory'
    ORDER BY isDefault DESC, createdAt, id
  `).all();
}

// Only the designer needs every field for its live edit preview. Actual print
// requests always resolve the saved template and authorize each ID again.
export function designSample(user: SessionUser): LabelItem {
  if (user.role !== "admin") throw new AuthError("FORBIDDEN", "仅管理员可预览模板设计");
  const row = db.transaction(() => {
    if (!user.isSystemAccount && !user.canViewInventory) return;
    const id = db.prepare<[], string>(`
      SELECT id FROM inventory WHERE deleted = 0 ORDER BY createdAt DESC, id LIMIT 1
    `).pluck().get();
    if (id) return machines(user, [id])[0];
  })();
  const values = row ? fieldValues(row) : {
    product: "品牌型号", config: "设备配置", sn: "TEST-128", itemNumber: "TEST-01", supplier: "供应商",
    purchasePrice: "采购价", inboundDate: "入库日期",
  };
  const sample: LabelItem = { id: row?.id ?? "", values, barcodes: {} };
  for (const key of fieldKeys) {
    const value = values[key];
    if (!value || /[^\x00-\x7f]/.test(value)) continue;
    try { sample.barcodes[key] = encode(value, 0, key); }
    catch (error) { if (!(error instanceof LabelError)) throw error; }
  }
  return sample;
}

export function readLabels(user: SessionUser, input: unknown) {
  if (user.role === "viewer") throw new AuthError("FORBIDDEN", "当前账号无权打印库存标签");
  assertInventoryView(user);
  if (!input || typeof input !== "object" || !("ids" in input)) throw new LabelError("请选择要打印的设备");
  const ids = inventoryIds(input.ids);
  const templateId = "templateId" in input ? input.templateId : undefined;
  if (templateId !== undefined && typeof templateId !== "string") throw new LabelError("请选择有效的标签模板");
  const { rows, selected, options } = db.transaction(() => {
    const rows = machines(user, ids);
    return { rows, ...resolveTemplates(templateRows(), templateId) };
  })();
  if (!options.length) throw new LabelError("暂无可用的库存标签模板，请核对模板尺寸和字段", 422);
  if (!selected) throw new LabelError("所选标签模板不存在或格式无效，请重新选择模板", 404, options);
  try {
    return { template: selected, options, items: labels(rows, selected) };
  } catch (error) {
    if (error instanceof LabelError) throw new LabelError(error.message, error.status, options);
    throw error;
  }
}

export type LabelBatch = ReturnType<typeof readLabels>;
