import { archives, inbound } from "../original-home/inventory-totals";
import { purchaseLedger, type Purchase } from "./trade-samples";

// Add a few fulfilled examples backed by actual preview archives, for drill-down and returns.
export const received = archives.map(device => {
  const { supplier, warehouse, date, purchaseNo } = inbound(device);
  return {
    supplier, warehouse, date, draft: false, buyer: "陈晓", quantity: 1,
    number: purchaseNo,
    external: `PO-${device.sn}`, amount: device.cost.toLocaleString("zh-CN"),
    items: [{ ...device, price: String(device.cost) }],
  };
});
// The final unit in the long draft is awaiting its scan at receipt.
export const drafts = purchaseLedger.filter(row => row.draft).map(order => {
  if (order.number !== "CG-1221-08") return order;
  const items = order.items.map((item, index) => ({
    ...item,
    spec: `${item.spec} · 8 GB`,
    sn: index === order.items.length - 1 ? "" : item.sn,
  }));
  return { ...order, items };
});
export const orders: PurchaseOrder[] = [...drafts, ...purchaseLedger.filter(row => !row.draft), ...received];

export const specifications: Record<string, string[]> = {
  笔记本电脑: ["处理器", "内存", "硬盘", "显卡", "屏幕", "颜色"],
  平板电脑: ["处理器", "颜色", "容量", "内存", "屏幕"],
  手机: ["颜色", "容量"],
  显卡: ["显卡型号（GPU）", "显存"],
};

export type Product = {
  model: string;
  brand?: string;
  year?: string;
  skuNote?: string;
  touchScreen?: string;
  type: string;
  attributes: Record<string, string>;
  sku?: "内置型号" | "手工 SKU";
};
export type PurchaseLine = Product & { id: number; sn: string; code: string; price: string; note: string };
export type PurchaseHeader = { supplier: string; external: string; warehouse: string; buyer: string; date: string; note: string };
type PurchaseItem = Purchase["items"][number] & Partial<Product> & { note?: string };
export type PurchaseOrder = Omit<Purchase, "items"> & { items: PurchaseItem[]; note?: string; preview?: boolean };

export const modelLibrary: Record<string, Product> = {
  mac: { sku: "内置型号", model: "MacBook Pro 14", type: "笔记本电脑", attributes: { 处理器: "M4 Pro", 内存: "24 GB", 硬盘: "512 GB" } },
  ipad: { sku: "内置型号", model: "iPad Air 11", type: "平板电脑", attributes: { 处理器: "M3", 容量: "128 GB", 颜色: "星光色", 内存: "8 GB" } },
  phone: { sku: "内置型号", model: "iPhone 16 Pro", type: "手机", attributes: { 容量: "256 GB", 颜色: "原色钛金属" } },
  card: { sku: "内置型号", model: "GeForce RTX 4070", type: "显卡", attributes: { "显卡型号（GPU）": "RTX 4070", 显存: "12 GB · GDDR6X" } },
  x1: { sku: "手工 SKU", brand: "联想", year: "2024", model: "ThinkPad X1 Carbon", type: "笔记本电脑", attributes: { 处理器: "Ultra 7", 内存: "32 GB", 硬盘: "1 TB" } },
  elite: { sku: "手工 SKU", brand: "惠普", year: "2024", model: "EliteBook 840", type: "笔记本电脑", attributes: { 处理器: "i7", 内存: "16 GB", 硬盘: "512 GB" } },
};
export const blankProduct: Product = { type: "笔记本电脑", model: "", attributes: {} };

export function requiredSpecs(product: Product) {
  if (product.type === "手机") return ["容量", "颜色"];
  if (product.type === "显卡") return ["显卡型号（GPU）"];
  const required = ["处理器", "内存"];
  if (!product.sku) required.push(product.type === "平板电脑" ? "容量" : "硬盘");
  return required;
}

export function specText(item: Product) {
  return specifications[item.type].map(field => item.attributes[field]).filter(Boolean).join(" · ");
}

export function fromDraft(item: PurchaseItem, id: number): PurchaseLine {
  const values = item.spec.split(" · ");
  const attributes = item.attributes ?? Object.fromEntries(specifications[item.type].map((name, index) => [name, values[index] || ""]));
  return { ...item, attributes, id, note: item.note || "" };
}

export function money(amount: number) {
  return amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function parsePrice(value: string) {
  const text = value.trim();
  return /^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(text) && Number.isSafeInteger(Math.round(Number(text) * 100))
    ? Number(text) : undefined;
}

export function cents(row: PurchaseLine) {
  return Math.round((parsePrice(row.price) || 0) * 100);
}

export function purchaseTotal(rows: PurchaseLine[]) {
  return money(rows.reduce((amount, row) => amount + cents(row), 0) / 100);
}

function normalize(value: string) {
  return value.trim().toUpperCase();
}

function conflicts(lines: PurchaseLine[], field: "sn" | "code", ledger: PurchaseOrder[], current?: string) {
  const matches = new Map<string, number[]>();
  lines.forEach((row, index) => {
    const value = normalize(row[field]);
    if (!value) return;
    const positions = matches.get(value) || [];
    positions.push(index + 1);
    matches.set(value, positions);
  });
  const locations = new Map<string, string>();
  for (const order of ledger) {
    if (order.number === current) continue;
    for (const item of order.items) {
      const value = normalize(item[field]);
      if (value) locations.set(value, order.draft ? `草稿 ${order.number}` : `库存 ${item.code}`);
    }
  }
  return (row: PurchaseLine, index: number) => {
    const value = normalize(row[field]);
    if (!value) return;
    const other = matches.get(value)?.find(position => position !== index + 1);
    const label = field === "sn" ? "SN" : "设备编号";
    if (other) return `${label} 与第 ${other} 行重复`;
    const source = locations.get(value);
    if (source) return `${label} 与${source} 冲突`;
  };
}

// All conflict feedback is local to this preview snapshot.
export function reviewLines(lines: PurchaseLine[], current?: string, mode: "inbound" | "draft" = "inbound", ledger = orders) {
  const snConflict = conflicts(lines, "sn", ledger, current);
  const codeConflict = conflicts(lines, "code", ledger, current);
  return lines.map((row, index) => {
    const issues: Partial<Record<"model" | "sn" | "code" | "price", string>> = {};
    const missing = requiredSpecs(row).filter(field => !row.attributes[field]?.trim());
    if (!row.model.trim()) issues.model = "未选型号";
    else if (missing.length) issues.model = `请补齐${missing.join("、")}`;
    const duplicateSn = snConflict(row, index);
    const duplicateCode = codeConflict(row, index);
    if (mode === "inbound" && !row.sn.trim()) issues.sn = "缺少 SN";
    else if (duplicateSn) issues.sn = duplicateSn;
    if (duplicateCode) issues.code = duplicateCode;
    const price = parsePrice(row.price);
    if (price === undefined && row.price.trim()) issues.price = "采购价须为非负金额，最多两位小数";
    else if (mode === "inbound" && row.type !== "显卡" && !price) issues.price = "请填写大于 0 的采购价";
    return issues;
  });
}
