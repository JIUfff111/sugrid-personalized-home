import { CircuitBoard, Laptop, Smartphone, Tablet } from "lucide-react";
import { useSyncExternalStore } from "react";
import { archives, type Device } from "../original-home/inventory-totals";
import { beijingDate } from "./business-time";
import { updateInventory } from "./use-inventory-preview";
import { previewStore } from "./preview-store";
import {
  orders, parsePrice, purchaseTotal, reviewLines, specText, modelLibrary,
  type Product, type PurchaseHeader, type PurchaseLine, type PurchaseOrder,
} from "./purchase-model";

// Each browser tab starts with the same samples. Keep stable references between edits.
let ledger = orders;
const issued = new Set(orders.map(order => order.number));
const listeners = new Set<() => void>();
export const purchaseCatalog = previewStore(modelLibrary);

export function addManualProduct(product: Product) {
  const library = purchaseCatalog.read();
  const key = (item: Product) => [item.type, item.brand, item.model, item.year].join("|").toUpperCase().replace(/\s+/g, "");
  if (Object.values(library).some(item => item.sku === "手工 SKU" && key(item) === key(product))) return false;
  purchaseCatalog.publish({ ...library, [`manual-${Object.keys(library).length}`]: product });
  return true;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function usePurchaseOrders() {
  return useSyncExternalStore(subscribe, () => ledger, () => orders);
}

function nextNumber(date: string) {
  const prefix = `CG-${date.slice(5).replace("-", "")}-`;
  let index = 1;
  while (issued.has(prefix + String(index).padStart(2, "0"))) index++;
  return prefix + String(index).padStart(2, "0");
}

function assignCodes(rows: PurchaseLine[], number: string) {
  const used = new Set(ledger.flatMap(order => order.items.map(item => item.code.trim().toUpperCase())));
  rows.forEach(row => used.add(row.code.trim().toUpperCase()));
  let sequence = 1;
  return rows.map(row => {
    let code = row.code.trim();
    if (!code) {
      do {
        code = `SC-${number.slice(3)}-${String(sequence++).padStart(3, "0")}`;
      } while (used.has(code));
      used.add(code);
    }
    return { ...row, code, sn: row.sn.trim() };
  });
}

function asDevice(row: PurchaseLine, header: PurchaseHeader, purchaseNo: string, date: string): Device {
  const { type, sn, code, attributes, model } = row;
  const { warehouse, supplier } = header;
  const sample = archives.find(item => item.model === model && item.type === type);
  const icon = { 平板电脑: Tablet, 手机: Smartphone, 显卡: CircuitBoard }[type] || Laptop;
  const brand = row.brand || sample?.brand || (/^(iPad|iPhone|MacBook)\b/.test(model) ? "Apple" : model.trim().split(/\s+/)[0]);
  return {
    type, model, sn, code, brand, icon, warehouse, date, days: 0, spec: specText(row), cost: parsePrice(row.price) || 0,
    source: "采购入库", from: supplier, destination: "在库", inbound: { date, warehouse, supplier, purchaseNo },
    inboundDays: 0, overdue: false, dueDate: "", reservation: "", customStatusId: "", remarks: row.note,
    cpu: attributes.处理器 || "", ram: attributes.内存 || "", storage: attributes.硬盘 || attributes.容量 || "",
    color: attributes.颜色 || "", screen: attributes.屏幕 || "", gpu: attributes.显卡 || attributes["显卡型号（GPU）"] || "",
    touchScreen: row.touchScreen ?? (["平板电脑", "手机"].includes(type) ? "1" : type === "显卡" ? "" : "0"),
    year: row.year || sample?.year || "", skuNote: row.skuNote,
    business: ["sales", "rentals", "transfers", "supplierReturns"],
  };
}

export function savePurchase(header: PurchaseHeader, rows: PurchaseLine[], mode: "draft" | "inbound", previous?: PurchaseOrder) {
  if (previous && (!previous.draft || !ledger.includes(previous))) return;
  if (!rows.length || reviewLines(rows, previous?.number, mode, ledger).some(issue => Object.keys(issue).length)) return;
  const number = previous?.number || nextNumber(header.date);
  const draft = mode === "draft";
  const lines = draft ? rows : assignCodes(rows, number);
  const record: PurchaseOrder = {
    ...header, number, draft, preview: true, quantity: lines.length, amount: purchaseTotal(lines),
    items: lines.map(row => ({ ...row, spec: specText(row) })),
  };
  const records = [record, ...ledger.filter(order => order.number !== number)];
  if (!draft) {
    const inboundDate = beijingDate();
    updateInventory(lines.map(row => asDevice(row, header, number, inboundDate)));
  }
  issued.add(number);
  ledger = records;
  listeners.forEach(notify => notify());
  return record;
}

export function deletePurchaseDraft(order: PurchaseOrder) {
  if (!order.draft || !ledger.includes(order)) return;
  ledger = ledger.filter(item => item !== order);
  listeners.forEach(notify => notify());
}
