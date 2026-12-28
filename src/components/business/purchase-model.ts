export const specifications: Record<string, string[]> = {
  笔记本电脑: ["处理器", "内存", "硬盘", "显卡", "屏幕", "颜色"],
  平板电脑: ["处理器", "颜色", "容量", "内存", "屏幕", "显卡"],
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
  catalogId?: string;
};
export type PurchaseLine = Product & {
  id: number; itemId?: string; sn: string; code: string; price: string; originalPrice?: number; note: string;
};
export type PurchaseHeader = { supplier: string; external: string; warehouse: string; buyer: string; date: string; note: string };
export const blankProduct: Product = { type: "笔记本电脑", model: "", attributes: {} };

export function requiredSpecs(product: Product) {
  if (product.type === "手机") return ["容量", "颜色"];
  if (product.type === "显卡") return ["显卡型号（GPU）"];
  const required = ["处理器", "内存"];
  if (!product.sku) required.push(product.type === "平板电脑" ? "容量" : "硬盘");
  return required;
}

export function specText(item: Product) {
  return (specifications[item.type] ?? []).map(field => item.attributes[field]).filter(Boolean).join(" · ");
}

export function money(amount: number) {
  return amount.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function parsePrice(value: string) {
  const text = value.trim();
  return /^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(text) && Number.isSafeInteger(Math.round(Number(text) * 100))
    ? Number(text) : undefined;
}

// A legacy draft can carry a unit price with sub-cent precision. Preserve its
// exact numeric value only on that same line while the text remains unchanged.
export function linePrice(row: PurchaseLine) {
  const price = row.originalPrice;
  if (row.itemId && price != null && price >= 0 && price <= Number.MAX_SAFE_INTEGER / 100 && row.price.trim() === String(price)) {
    return price;
  }
  return parsePrice(row.price);
}

export function displayPrice(row: PurchaseLine) {
  const parsed = parsePrice(row.price);
  return parsed === undefined && row.price.trim() ? row.price.trim() : money(parsed || 0);
}

export function purchaseTotal(rows: PurchaseLine[]) {
  return money(rows.reduce((amount, row) => amount + (linePrice(row) || 0), 0));
}

function normalize(value: string) {
  return value.trim().toUpperCase();
}

function conflicts(lines: PurchaseLine[], field: "sn" | "code") {
  const matches = new Map<string, number[]>();
  lines.forEach((row, index) => {
    const value = normalize(row[field]);
    if (!value) return;
    const positions = matches.get(value) || [];
    positions.push(index + 1);
    matches.set(value, positions);
  });
  return (row: PurchaseLine, index: number) => {
    const value = normalize(row[field]);
    if (!value) return;
    const other = matches.get(value)?.find(position => position !== index + 1);
    const label = field === "sn" ? "SN" : "设备编号";
    if (other) return `${label} 与第 ${other} 行重复`;
  };
}

// The server resolves conflicts with inventory and other drafts inside the write transaction.
export function reviewLines(lines: PurchaseLine[], mode: "inbound" | "draft" = "inbound") {
  const snConflict = conflicts(lines, "sn");
  const codeConflict = conflicts(lines, "code");
  return lines.map((row, index) => {
    const issues: Partial<Record<"model" | "sn" | "code" | "price", string>> = {};
    const missing = requiredSpecs(row).filter(field => !row.attributes[field]?.trim());
    if (!row.model.trim()) issues.model = "未选型号";
    else if (!row.brand?.trim()) issues.model = "缺少品牌";
    else if (row.year && (!/^\d{4}$/.test(row.year) || Number(row.year) < 1900 || Number(row.year) > 2100)) issues.model = "年份应在 1900 至 2100 之间";
    else if (missing.length) issues.model = `请补齐${missing.join("、")}`;
    const duplicateSn = snConflict(row, index);
    const duplicateCode = codeConflict(row, index);
    if (mode === "inbound" && !row.sn.trim()) issues.sn = "缺少 SN";
    else if (duplicateSn) issues.sn = duplicateSn;
    if (duplicateCode) issues.code = duplicateCode;
    const price = linePrice(row);
    if (price === undefined && row.price.trim()) issues.price = "采购价须为非负金额，最多两位小数";
    else if (mode === "inbound" && row.type !== "显卡" && !price) issues.price = "请填写大于 0 的采购价";
    return issues;
  });
}
