import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, invalid, text } from "@/lib/trade";
import { saleSource } from "./sources";
import type { Ticket } from "./read";

export type Activity = { actor: string; id: string; now: string };
export type Machine = { inventoryId: string; warehouseId: string };

export function inputText(value: unknown, label: string, limit = 1000) {
  if (value != null && typeof value !== "string") invalid(`${label}须为文本`);
  const result = text(value);
  if (result.length > limit) invalid(`${label}不能超过 ${limit} 个字符`);
  return result;
}

export function move(ctx: Activity, machine: Machine, type: string, note: string, previous?: string) {
  const { inventoryId, warehouseId } = machine;
  const inbound = type === "sales_return" || type === "after_sale_restock";
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,
    movementType,referenceType,referenceId,actorId,note,statusFrom,createdAt)
    VALUES (?,?,?,?,?,?,'after_sale',?,?,?,?,?)`).run(randomUUID(), inventoryId, warehouseId,
      type === "exchange_out" ? warehouseId : null, inbound ? warehouseId : null,
      type, ctx.id, ctx.actor, note, previous ?? null, ctx.now);
}

export function originalSale(item: Ticket) {
  const source = saleSource(item.inventoryId, item.salesRecordId || "");
  if (source.warning || source.sellingPrice === null) conflict(source.warning || "原销售金额待核实");
  return { ...source, sellingPrice: source.sellingPrice };
}

export function updateOriginal(ctx: Activity, machine: Machine, target: "sold" | "in_stock", expected = "after_sale") {
  const clear = target === "in_stock";
  if (clear && !db.prepare("SELECT 1 FROM warehouses WHERE id=? AND status='active'").get(machine.warehouseId)) {
    conflict("原仓已停用或不存在，请先恢复原仓");
  }
  const result = db.prepare(`UPDATE inventory SET status=?,updatedAt=?
    ${clear ? ",soldDate=NULL,sellingPrice=NULL,saleChannel=NULL,saleOrderNo=NULL,profit=NULL" : ""}
    WHERE id=? AND warehouseId=? AND status=? AND deleted=0`).run(target, ctx.now, machine.inventoryId, machine.warehouseId, expected);
  if (result.changes !== 1) conflict("原机状态或仓库已变化，请重新核对");
}

export function endStorage(ctx: Activity, next: "restocked" | "released") {
  const result = db.prepare(`UPDATE after_sale_stock SET stockStatus=?,updatedAt=? WHERE afterSaleId=? AND stockStatus='stored'`)
    .run(next, ctx.now, ctx.id);
  if (result.changes !== 1) conflict("原机暂存记录已变化，请重新核对");
}
