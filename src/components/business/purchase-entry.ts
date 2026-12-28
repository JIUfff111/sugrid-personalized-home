import type { PurchaseCatalog } from "@/modules/catalog/read";
import type { PurchaseDetailData } from "@/modules/purchases/read";
import type { PurchaseReceipt } from "@/modules/purchases/write";
import { validDate } from "./business-time";
import { blankProduct, linePrice, parsePrice, specifications, type Product, type PurchaseHeader, type PurchaseLine } from "./purchase-model";

export type CatalogModel = PurchaseCatalog["models"][number];
export type PurchaseVersion = Pick<PurchaseReceipt, "id" | "purchaseNo" | "revision">;
export type PurchaseMode = "draft" | "inbound";
export type PurchaseError = { id: number; field: "sn" | "code" | "price" | "model"; message: string };
export type PurchaseEdit = { header: PurchaseHeader; rows: PurchaseLine[]; order?: PurchaseVersion };

export const optionKeys: Record<string, keyof Pick<CatalogModel,
  "cpuOptions" | "ramOptions" | "gpuOptions" | "storageOptions" | "screenOptions" | "colorOptions">> = {
  处理器: "cpuOptions", 内存: "ramOptions", 显存: "ramOptions", 显卡: "gpuOptions", "显卡型号（GPU）": "gpuOptions",
  硬盘: "storageOptions", 容量: "storageOptions", 屏幕: "screenOptions", 颜色: "colorOptions",
};

export function catalogProduct(model: CatalogModel): Product {
  const type = model.productType;
  const attributes: Record<string, string> = {};
  for (const name of specifications[type] ?? []) {
    const options = model[optionKeys[name]];
    if (options.length === 1) attributes[name] = options[0];
  }
  return {
    catalogId: model.id, sku: model.source === "builtin" ? "内置型号" : "手工 SKU",
    type, brand: model.brand, model: model.model, year: model.year?.toString(), attributes,
    touchScreen: type === "显卡" ? undefined : type === "笔记本电脑" ? "0" : "1",
  };
}

export function productFor(line?: PurchaseLine): Product {
  if (!line) return blankProduct;
  const { model, type, attributes, sku, catalogId, brand, year, skuNote, touchScreen } = line;
  return { model, type, attributes, sku, catalogId, brand, year, skuNote, touchScreen };
}

export function blankLine(id: number, last?: PurchaseLine): PurchaseLine {
  const price = last && parsePrice(last.price) !== undefined ? last.price : "";
  return { ...productFor(last), id, sn: "", code: "", note: "", price };
}

export function pasteLines(text: string, product: Product, price: string, note: string) {
  if (!text.trim()) return [];
  const lines = text.split(/\r\n?|\n/);
  // Clipboard tables commonly end in a newline. Empty rows inside the batch
  // still represent machines whose serial numbers have yet to be scanned.
  if (lines.at(-1) === "") lines.pop();
  return lines.map(row => {
    const [sn, code = "", amount = ""] = row.split("\t");
    return { ...product, sn: sn.trim(), code: code.trim(), price: amount.trim() || price, note };
  });
}

export function draftLine(item: PurchaseDetailData["items"][number], id: number): PurchaseLine {
  const type = item.productType === "游戏本" ? "笔记本电脑" : item.productType;
  const attributes = {
    处理器: item.cpu, [type === "显卡" ? "显存" : "内存"]: item.ram,
    [type === "显卡" ? "显卡型号（GPU）" : "显卡"]: item.gpu ?? "",
    [type === "平板电脑" || type === "手机" ? "容量" : "硬盘"]: item.storage,
    屏幕: item.screen, 颜色: item.color ?? "",
  };
  return {
    id, itemId: item.id, sn: item.sn, code: item.itemNumber, price: String(item.purchasePrice), originalPrice: item.purchasePrice,
    note: item.remark ?? "",
    type, model: item.model, brand: item.brand, year: item.year?.toString(), skuNote: item.skuRemark ?? "", attributes,
    sku: item.manualSkuId ? "手工 SKU" : item.skuId ? "内置型号" : undefined,
    catalogId: item.manualSkuId || item.skuId || undefined,
    touchScreen: item.touchScreen == null ? undefined : item.touchScreen ? "1" : "0",
  };
}

export function initialPurchase(catalog: PurchaseCatalog, params: URLSearchParams, userId: string, date: string, detail?: PurchaseDetailData): PurchaseEdit {
  if (detail) {
    const { id, purchaseNo, revision, supplierId, warehouseId, supplierOrderNo, purchasedBy, purchaseDate, remark } = detail;
    const buyer = catalog.buyers.find(row => row.id === purchasedBy)
      ?? catalog.buyers.find(row => row.username.toLowerCase() === purchasedBy?.toLowerCase());
    const sameName = catalog.buyers.filter(row => row.name === purchasedBy);
    return {
      order: { id, purchaseNo, revision },
      header: {
        supplier: supplierId, external: supplierOrderNo, warehouse: warehouseId, date: purchaseDate,
        buyer: purchasedBy === "当前用户" ? userId : buyer?.id ?? (sameName.length === 1 ? sameName[0].id : purchasedBy), note: remark || "",
      },
      rows: detail.items.map(draftLine),
    };
  }
  const warehouse = params.get("warehouseId") || catalog.warehouses.find(row => row.isDefault)?.id || catalog.warehouses[0]?.id || "";
  const supplier = catalog.suppliers.find(row => row.id === params.get("supplierId"));
  const manual = catalog.models.find(row => row.source === "manual" && row.id === params.get("manualSkuId"));
  return {
    header: { supplier: supplier?.id || "", external: "", warehouse, buyer: userId, date, note: "" },
    rows: [{ ...blankLine(0), ...(manual && catalogProduct(manual)) }],
  };
}

export function draftProblem(detail: PurchaseDetailData, id: string) {
  if (!detail || detail.id !== id) return "采购单与请求不符，请重新读取。";
  if (detail.isInbounded) return `采购单 ${detail.purchaseNo} 已入库。`;
  if (!Number.isSafeInteger(detail.revision) || detail.revision < 1) return "未获取到有效的采购单版本，请重新读取。";
  if (!detail.items?.length || detail.items.some(row => !row.id) || detail.items.length !== detail.totalQuantity
    || new Set(detail.items.map(row => row.id)).size !== detail.items.length) {
    return "采购明细不完整，请重新读取。";
  }
}

export function reviewHeader(header: PurchaseHeader, catalog: PurchaseCatalog, scan: string) {
  const problems: { label: string; message: string }[] = [];
  if (!catalog.suppliers.some(row => row.id === header.supplier)) {
    problems.push({ label: "供应商", message: "请选择启用的供应商" });
  }
  if (!catalog.warehouses.some(row => row.id === header.warehouse)) {
    problems.push({ label: "入库仓库", message: "请选择启用的入库仓库" });
  }
  if (!validDate(header.date)) problems.push({ label: "采购日期", message: "请填写有效的采购日期（YYYY-MM-DD）" });
  if (!catalog.buyers.some(row => row.id === header.buyer)) problems.push({ label: "采购人", message: "请选择有效的采购人" });
  if (scan.trim()) problems.push({ label: "连续扫描 SN", message: "扫描框还有未录入的 SN，请按回车加入或清空" });
  return problems;
}

function linePayload(row: PurchaseLine) {
  const fields = row.attributes;
  return {
    id: row.itemId, skuId: row.sku === "内置型号" ? row.catalogId : undefined,
    manualSkuId: row.sku === "手工 SKU" ? row.catalogId : undefined,
    productType: row.type, brand: row.brand?.trim(), model: row.model.trim(), year: row.year ? Number(row.year) : null,
    cpu: fields.处理器 || "", ram: fields.内存 || fields.显存 || "", gpu: fields.显卡 || fields["显卡型号（GPU）"] || "",
    storage: fields.硬盘 || fields.容量 || "", screen: fields.屏幕 || "", color: fields.颜色 || "",
    touchScreen: row.touchScreen ? row.touchScreen === "1" : null,
    sn: row.sn.trim(), itemNumber: row.code.trim(), purchasePrice: linePrice(row) ?? 0,
    remark: row.note.trim(), skuRemark: row.skuNote?.trim() || "",
  };
}

// Retain this exact serialized request until the server acknowledges it, even across a network retry.
export function purchaseRequest({ header, rows, order }: PurchaseEdit, mode: PurchaseMode, operationId: string) {
  const payload = {
    operationId,
    ...(order ? { id: order.id, expectedRevision: order.revision, action: mode } : { status: mode === "inbound" ? "completed" : "draft" }),
    supplierId: header.supplier, warehouseId: header.warehouse, purchasedBy: header.buyer,
    purchaseDate: header.date, supplierOrderNo: header.external.trim(), remark: header.note.trim(), items: rows.map(linePayload),
  };
  return { method: order ? "PATCH" : "POST", body: JSON.stringify(payload), mode };
}

export function validReceipt(receipt: PurchaseReceipt, mode: PurchaseMode, { order, rows }: PurchaseEdit) {
  const matches = (ids: string[], size: number) => Array.isArray(ids) && ids.length === size
    && ids.every(id => typeof id === "string" && id.trim()) && new Set(ids).size === size;
  return !!receipt?.id && !!receipt.purchaseNo && receipt.revision === (order?.revision ?? 0) + 1
    && (!order || (receipt.id === order.id && receipt.purchaseNo === order.purchaseNo))
    && matches(receipt.itemIds, rows.length) && matches(receipt.inventoryIds, mode === "draft" ? 0 : rows.length)
    && rows.every((row, index) => !row.itemId || row.itemId === receipt.itemIds[index]);
}

export function savedDraft(edit: PurchaseEdit, receipt: PurchaseReceipt): PurchaseEdit {
  const { id, purchaseNo, revision, itemIds } = receipt;
  const rows = edit.rows.map((row, index) => ({ ...row, itemId: itemIds[index], originalPrice: linePrice(row) ?? 0 }));
  return { header: edit.header, order: { id, purchaseNo, revision }, rows };
}

export function rowErrors(rows: PurchaseLine[], details: unknown, message: string): PurchaseError[] {
  if (!details || typeof details !== "object") return [];
  if ("kind" in details && details.kind === "sn_conflicts" && "conflicts" in details && Array.isArray(details.conflicts)) {
    const errors: PurchaseError[] = [];
    for (const conflict of details.conflicts) {
      const row = rows[conflict?.itemIndex];
      if (!row) continue;
      const reasons = conflict.reasons?.map((reason: { message: string }) => reason.message).filter(Boolean);
      errors.push({ id: row.id, field: "sn", message: reasons?.join("、") || message });
    }
    return errors;
  }
  if (!("itemIndex" in details) || typeof details.itemIndex !== "number" || !rows[details.itemIndex]) return [];
  const key = "field" in details ? details.field : "";
  const field = key === "itemNumber" ? "code" : key === "sn" ? "sn" : key === "purchasePrice" ? "price" : "model";
  return [{ id: rows[details.itemIndex].id, field, message }];
}
