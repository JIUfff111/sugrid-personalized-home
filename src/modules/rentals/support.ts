import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, inputText, invalid, object, text, type Data } from "@/lib/trade";
import { rentalDetail, type RentalMachine, type RentalOrder } from "./read";
import { cents } from "./terms";

export type Context = { actor: string; now: string; today: string };

export function currentOrder(body: Data, today: string) {
  const key = text(body.orderKey) || (text(body.rentalOrderId) ? `order:${text(body.rentalOrderId)}` : "");
  const order = rentalDetail(key, today);
  if (body.expectedRevision !== order.revision || (body.rentalOrderId && body.rentalOrderId !== order.orderId)) {
    conflict("租赁单已变化，请重新读取并核对设备和金额");
  }
  return order;
}

export function machine(order: RentalOrder, id: unknown, active = true) {
  const item = order.machines.find(row => row.id === id);
  if (!item) conflict("该租赁设备已不在本单，请重新核对");
  if (active && (item.status !== "renting" || !item.linked)) conflict(`${item.sn} 的库存或租赁状态已变化`);
  return item;
}

export function list(raw: unknown, limit: number, label: string): Data[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > limit || !raw.every(object)) invalid(`${label}每次须为 1 至 ${limit} 项`);
  return raw;
}

export function required(raw: unknown, label: string, max: number) {
  const value = inputText(raw, label, max);
  if (!value) invalid(`请填写${label}`);
  return value;
}

export function amount(raw: unknown, label: string, signed = false) {
  const value = cents(raw);
  if (value === null || !signed && value < 0) invalid(`请填写有效的${label}，金额最多保留两位小数`);
  return value;
}

export function safeAmount(value: number) {
  if (!Number.isSafeInteger(value) || cents(value / 100) !== value) invalid("金额超出有效范围");
  return value / 100;
}

export function audit(ctx: Context, orderId: string | null, recordId: string, type: string, note: string, before: unknown, after: unknown) {
  db.prepare(`INSERT INTO rental_events(id,rentalRecordId,rentalOrderId,eventType,note,beforeData,afterData,actorId,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(randomUUID(), recordId, orderId, type, note, JSON.stringify(before), JSON.stringify(after), ctx.actor, ctx.now);
}

export function syncDates(ctx: Context, orderId: string | null) {
  if (!orderId) return;
  const result = db.prepare(`UPDATE rental_orders SET (rentalStartDate,rentalEndDate)=(
    SELECT MIN(rentalStartDate),MAX(rentalEndDate) FROM rental_records WHERE rentalOrderId=? AND deleted=0
  ),updatedAt=? WHERE id=?`).run(orderId, ctx.now, orderId);
  if (result.changes !== 1) conflict("订单已变化");
}

export function recordFollowUp(ctx: Context, order: RentalOrder, item: RentalMachine, body: Data) {
  const note = required(body.note, "异常跟进说明", 1000);
  audit(ctx, order.orderId, item.id, "exception_followup", note, { endDate: item.rentalEndDate }, { followUp: note });
}
