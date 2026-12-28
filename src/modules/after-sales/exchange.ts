import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, displayTime, invalid, parse, sum, text, type Data } from "@/lib/trade";
import { blocked, stockById, type Stock } from "@/modules/inventory/candidates";
import { closeRegistration } from "@/modules/inventory/outbound";
import { inputText, move, originalSale, type Activity } from "./events";
import { matchesSerial } from "./workflow";
import type { Ticket } from "./read";

function eligible(id: string) {
  const row = stockById([id], "exchange").get(id);
  if (!row) conflict("替换机已不存在，请重新选择");
  if (row.reason) conflict(`${row.sn} ${blocked(row)}`);
  return row;
}

export function releaseEvent(ctx: Activity, id: string, note: string) {
  const warehouseId = db.prepare<[string], string>("SELECT warehouseId FROM inventory WHERE id=?").pluck().get(id);
  if (!warehouseId) conflict("原预留设备缺失，请核对工单");
  move(ctx, { inventoryId: id, warehouseId }, "after_sale_reservation_release", note);
}

export function reserve(ctx: Activity, item: Ticket, body: Data) {
  const id = body.action === "reserve_exchange" ? text(body.replacementInventoryId) : null;
  if (id === "" || id === item.inventoryId) invalid("请另选一台在仓、可售的设备");
  if (id === item.reservedReplacementId) invalid("替换机未发生变化");
  const row = id ? eligible(id) : null;
  if (row && body.expectedSn !== undefined && body.expectedSn !== row.sn) conflict("替换机 SN 已变化，请重新选择");
  const note = inputText(body.processingNote, "交接备注");
  db.prepare(`UPDATE after_sale_records SET status='processing',processingAt=COALESCE(processingAt,?),
    processingBy=COALESCE(processingBy,?),processingNote=COALESCE(?,processingNote),reservedReplacementId=?,
    reservedReplacementSn=?,updatedAt=? WHERE id=?`).run(ctx.now, ctx.actor, note || null, id, row?.sn ?? null, ctx.now, ctx.id);
  if (item.status === "received") move(ctx, item, "after_sale_start_processing", note || "开始换货处理");
  if (item.reservedReplacementId) releaseEvent(ctx, item.reservedReplacementId, row ? "改选替换机" : "解除预留");
  if (row) move(ctx, { inventoryId: row.id, warehouseId: row.warehouseId }, "after_sale_reserve", note || "已预留，待发货");
}

function recordDelivery(ctx: Activity, item: Ticket, row: Stock, original: ReturnType<typeof originalSale>, tracking: string) {
  const saleId = original.salesRecordId;
  if (!saleId) return;
  const { sn, itemNumber, brand, model, year, productType, cpu, ram, gpu, storage, screen, color, touchScreen, purchasePrice, warehouseId, warehouseName } = row;
  const { sellingPrice } = original;
  const profit = sum(sellingPrice, -purchasePrice);
  const line = { inventoryId: row.id, sn, itemNumber, brand, model, year, productType, cpu, ram, gpu, storage, screen, color,
    touchScreen, purchasePrice, sellingPrice, profit, warehouseId, warehouseName, afterSaleId: ctx.id, itemType: "exchange",
    originalInventoryId: item.inventoryId, shippedReplacementTrackingNo: tracking, createdAt: ctx.now };
  db.prepare(`INSERT INTO sales_record_items(id,salesRecordId,saleRecordId,inventoryId,sn,purchasePrice,sellingPrice,profit,
    warehouseId,snapshot,afterSaleId,itemType,originalInventoryId,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,'exchange',?,?)`)
    .run(randomUUID(), saleId, saleId, row.id, sn, purchasePrice, sellingPrice, profit, warehouseId, JSON.stringify(line),
      ctx.id, item.inventoryId, ctx.now);
  const previous = parse(db.prepare<[string], string>("SELECT items FROM sales_records WHERE id=?").pluck().get(saleId));
  if (Array.isArray(previous)) db.prepare("UPDATE sales_records SET items=? WHERE id=?").run(JSON.stringify([...previous, line]), saleId);
}

export function ship(ctx: Activity, item: Ticket, body: Data) {
  const id = item.reservedReplacementId;
  if (!id || item.status !== "processing") conflict("请先预留替换机");
  const sn = inputText(body.confirmedReplacementSn, "实发 SN", 206);
  const tracking = inputText(body.shippingTrackingNo, "寄出运单号", 100);
  if (!sn || !tracking) invalid("请扫描实际发货设备的 SN 并填写寄出运单号");
  if (tracking.toLowerCase() === text(item.returnTrackingNo).toLowerCase()) invalid("寄出运单号不能与寄回运单号相同");
  const original = originalSale(item);
  // The reservation trigger protects the outgoing machine. Only this transaction
  // can consume its own lock. A failed scan or a later write restores it.
  const result = db.prepare(`UPDATE after_sale_records SET status='resolved',replacementInventoryId=?,reservedReplacementId=NULL,
    reservedReplacementSn=NULL,shippedReplacementTrackingNo=?,resolvedAt=?,resolutionNote=?,updatedAt=?
    WHERE id=? AND status='processing' AND reservedReplacementId=? AND deleted=0`)
    .run(id, tracking, ctx.now, inputText(body.resolutionNote, "发货备注") || "替换机已寄出", ctx.now, item.id, id);
  if (result.changes !== 1) conflict("预留记录已变化");
  const row = eligible(id);
  if (row.sn !== item.reservedReplacementSn) conflict("替换机 SN 已变化，请重新预留");
  if (!matchesSerial(sn, row.sn)) invalid("实发 SN 与已预留替换机不符，请核对实物");
  closeRegistration(row, { ...ctx, referenceType: "after_sale", referenceId: item.id, next: "sold", note: "换货交付" });
  const updated = db.prepare(`UPDATE inventory SET status='sold',currentStatusRecordId=NULL,soldDate=?,sellingPrice=?,
    saleChannel=?,saleOrderNo=?,profit=?,updatedAt=? WHERE id=? AND status=? AND deleted=0`)
    .run(displayTime(ctx.now).slice(0, 10), original.sellingPrice, original.saleChannel, original.saleOrderNo,
      sum(original.sellingPrice, -row.purchasePrice), ctx.now, id, row.status);
  if (updated.changes !== 1) conflict("替换机状态已变化");
  recordDelivery(ctx, item, row, original, tracking);
  move(ctx, { inventoryId: id, warehouseId: row.warehouseId }, "exchange_out", `替换机寄出 · ${tracking}`, row.status);
}
