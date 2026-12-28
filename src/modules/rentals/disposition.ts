import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { documentNumber } from "@/lib/document-number";
import { conflict, date, inputText, invalid, sum, text, type Data } from "@/lib/trade";
import { stockById } from "@/modules/inventory/candidates";
import type { RentalMachine, RentalOrder } from "./read";
import { amount, audit, machine, required, safeAmount, type Context } from "./support";

function returnSet(order: RentalOrder, body: Data) {
  if (body.action === "return") return [machine(order, body.rentalId || body.id)];
  const expected = body.expectedRentalRecordIds;
  if (!order.orderId || !Array.isArray(expected) || !expected.length || new Set(expected).size !== expected.length || expected.some(id => !text(id))) {
    invalid("请核对整单待归还的租赁设备清单");
  }
  const pending = order.machines.filter(row => row.status === "renting");
  if (pending.length !== expected.length || pending.some(row => !row.linked || !expected.includes(row.id))) {
    conflict("待归还的设备集合已变化，请重新核对整单");
  }
  return pending;
}

function actualDay(raw: unknown, label: string, today: string, items: RentalMachine[]) {
  const day = date(text(raw), label);
  if (day > today || items.some(item => day < item.rentalStartDate)) invalid(`${label}须在起租日与今天之间`);
  return day;
}

export function receive(ctx: Context, order: RentalOrder, body: Data) {
  const items = returnSet(order, body);
  const day = actualDay(body.returnDate, "实际归还日", ctx.today, items);
  const type = required(body.returnType, "归还方式", 100);
  const destination = text(body.returnWarehouseId);
  if (!db.prepare("SELECT 1 FROM warehouses WHERE id=? AND status='active'").get(destination)) invalid("请选择启用的实际接收仓库");
  const stock = db.prepare(`UPDATE inventory SET status='in_stock',warehouseId=?,rentalRecordId=NULL,updatedAt=?
    WHERE id=? AND status='renting' AND rentalRecordId=? AND deleted=0`);
  const record = db.prepare(`UPDATE rental_records SET status='returned',returnDate=?,returnType=?,updatedAt=?
    WHERE id=? AND status='renting' AND deleted=0`);
  const movement = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,movementType,
    referenceType,referenceId,actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,?,?,'rental_return','rental',?,?,?,'renting','in_stock',?)`);
  for (const item of items) {
    if (stock.run(destination, ctx.now, item.inventoryId, item.id).changes !== 1 || record.run(day, type, ctx.now, item.id).changes !== 1) {
      conflict(`${item.sn} 的租赁关联已变化，设备均未归还`);
    }
    movement.run(randomUUID(), item.inventoryId, destination, item.warehouseId, destination, item.id, ctx.actor,
      `${order.rentalNo} · ${type} · ${day}`, ctx.now);
    audit(ctx, order.orderId, item.id, "returned", `${type} · ${day}`, { status: item.status, warehouseId: item.warehouseId },
      { status: "returned", returnDate: day, returnType: type, warehouseId: destination });
  }
  return items.map(row => row.id);
}

function buyoutTerms(item: RentalMachine, body: Data) {
  const buyoutBuyerName = required(body.buyerName, "买断方", 120);
  const buyoutSource = required(body.buyoutSource, "买断来源", 100);
  const settlementNote = inputText(body.settlementNote, "结算说明", 500);
  const price = amount(body.sellingPrice, "买断价格");
  const returned = amount(body.depositRefundAmount ?? item.deposit, "押金退还");
  const applied = amount(body.depositAppliedAmount ?? 0, "押金抵买断款");
  const retained = amount(body.depositRetainedAmount ?? 0, "押金留存");
  const adjustment = amount(body.settlementAdjustment ?? 0, "买断应收调整", true);
  if (returned + applied + retained !== amount(item.deposit, "设备押金")) invalid("退还、抵买断款和留存合计应等于该机押金");
  if ((!price || adjustment || retained) && !settlementNote) invalid("零元买断、调整应收或留存押金请填写结算说明");
  return { buyoutBuyerName, buyoutSource, settlementNote, sellingPrice: price / 100, depositRefundAmount: returned / 100,
    depositAppliedAmount: applied / 100, depositRetainedAmount: retained / 100, settlementAdjustment: adjustment / 100,
    netDue: safeAmount(price + adjustment - applied) };
}

export function buyout(ctx: Context, order: RentalOrder, item: RentalMachine, body: Data) {
  const saleDate = actualDay(body.saleDate, "买断日期", ctx.today, [item]);
  const terms = buyoutTerms(item, body);
  const { sellingPrice } = terms;
  const saleOrderNo = inputText(body.saleOrderNo, "销售订单号", 100) || `ZLMB-${order.rentalNo}-${item.id.slice(-8)}`;
  const saleId = `sale_${randomUUID()}`;
  const recordNo = documentNumber("XS", saleDate);
  const profit = sum(sellingPrice, -item.purchasePrice);
  const note = `租赁买断 · ${order.rentalNo}`;
  const stock = stockById([item.inventoryId]).get(item.inventoryId);
  if (!stock || stock.place !== "renting" || stock.sn !== item.sn) conflict("租赁设备当前去向待核实");
  const { sn, itemNumber, productType, brand, model, year, cpu, ram, gpu, storage, screen, color, touchScreen, warehouseId, warehouseName } = stock;
  const line = { inventoryId: item.inventoryId, sn, itemNumber, productType, brand, model, year, cpu, ram, gpu, storage, screen, color,
    touchScreen, warehouseId, warehouseName, remark: note, purchasePrice: item.purchasePrice, profit, rentalRecordId: item.id,
    itemType: "sale", transactionType: "rental_buyout", ...terms };
  db.prepare(`INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,items,totalQuantity,totalCost,totalAmount,totalProfit,
    remark,createdBy,createdAt,transactionType,buyoutBuyerName,buyoutSource,depositRefundAmount,depositAppliedAmount,depositRetainedAmount,
    settlementAdjustment,settlementNote) VALUES (?,?,'租赁买断',?,?,?,1,?,?,?,?,?,?,'rental_buyout',?,?,?,?,?,?,?)`)
    .run(saleId, recordNo, saleOrderNo, saleDate, JSON.stringify([line]), item.purchasePrice, sellingPrice, profit, note, ctx.actor, ctx.now,
      terms.buyoutBuyerName, terms.buyoutSource, terms.depositRefundAmount, terms.depositAppliedAmount,
      terms.depositRetainedAmount, terms.settlementAdjustment, terms.settlementNote);
  db.prepare(`INSERT INTO sales_record_items(id,salesRecordId,saleRecordId,inventoryId,sn,warehouseId,snapshot,
    purchasePrice,sellingPrice,profit,remark,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), saleId, saleId,
      item.inventoryId, sn, warehouseId, JSON.stringify(line), item.purchasePrice, sellingPrice, profit, note, ctx.now);
  const updated = db.prepare(`UPDATE inventory SET status='sold',rentalRecordId=NULL,soldDate=?,sellingPrice=?,saleChannel='租赁买断',
    saleOrderNo=?,profit=?,updatedAt=? WHERE id=? AND status='renting' AND rentalRecordId=? AND deleted=0`)
    .run(saleDate, sellingPrice, saleOrderNo, profit, ctx.now, item.inventoryId, item.id);
  if (updated.changes !== 1) conflict("买断设备的库存状态已变化");
  db.prepare(`UPDATE rental_records SET status='purchased',returnDate=?,returnType='客户买断',sellingPrice=?,priceDifference=?,
    saleChannel='租赁买断',saleOrderNo=?,salesRecordId=?,updatedAt=? WHERE id=?`)
    .run(saleDate, sellingPrice, profit, saleOrderNo, saleId, ctx.now, item.id);
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,movementType,referenceType,
    referenceId,actorId,note,statusFrom,statusTo,snapshot,createdAt) VALUES (?,?,?,?,'sale','sales_record',?,?,?,'renting','sold',?,?)`)
    .run(randomUUID(), item.inventoryId, warehouseId, warehouseId, saleId, ctx.actor, note, JSON.stringify(line), ctx.now);
  audit(ctx, order.orderId, item.id, "buyout", `客户买断 · ${recordNo}`, { status: item.status, deposit: item.deposit },
    { status: "purchased", saleDate, salesRecordId: saleId, saleOrderNo, ...terms });
  return { salesRecordId: saleId, recordNo, netDue: terms.netDue };
}

export function cancelBuyout(ctx: Context, order: RentalOrder, item: RentalMachine, body: Data) {
  const reason = required(body.reason, "买断撤销原因", 500);
  const sale = item.salesRecordId;
  if (!sale || item.status !== "purchased" || item.inventoryStatus !== "sold") conflict("该设备已无可撤销的买断销售");
  const valid = db.prepare(`SELECT 1 FROM sales_records s WHERE s.id=? AND transactionType='rental_buyout' AND status='completed'
    AND deleted=0 AND NOT EXISTS (SELECT 1 FROM after_sale_records WHERE salesRecordId=s.id AND status<>'cancelled')
    AND NOT EXISTS (SELECT 1 FROM return_receipts WHERE salesRecordId=s.id)
    AND (SELECT movementType='sale' AND referenceType='sales_record' AND referenceId=s.id FROM inventory_movements
      WHERE inventoryId=? ORDER BY rowid DESC LIMIT 1)`).get(sale, item.inventoryId);
  if (!valid) conflict("买断记录存在后续业务或状态已变化，无法撤销");
  const updated = db.prepare(`UPDATE inventory SET status='renting',rentalRecordId=?,soldDate=NULL,sellingPrice=NULL,
    saleChannel=NULL,saleOrderNo=NULL,profit=NULL,updatedAt=? WHERE id=? AND deleted=0 AND sn=? AND status='sold' AND rentalRecordId IS NULL`)
    .run(item.id, ctx.now, item.inventoryId, item.sn);
  if (updated.changes !== 1) conflict("设备状态或序列号已变化");
  db.prepare(`UPDATE rental_records SET status='renting',returnDate=NULL,returnType=NULL,sellingPrice=NULL,priceDifference=NULL,
    saleChannel=NULL,saleOrderNo=NULL,salesRecordId=NULL,updatedAt=? WHERE id=?`).run(ctx.now, item.id);
  db.prepare(`UPDATE sales_records SET status='cancelled',cancelledBy=?,cancelledAt=?,cancelReason=? WHERE id=?`).run(ctx.actor, ctx.now, reason, sale);
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,movementType,referenceType,
    referenceId,actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,?,?,'sale_cancel','sales_record',?,?,?,'sold','renting',?)`)
    .run(randomUUID(), item.inventoryId, item.warehouseId, item.warehouseId, item.warehouseId, sale, ctx.actor, reason, ctx.now);
  audit(ctx, order.orderId, item.id, "buyout_reversed", reason, { status: "purchased", salesRecordId: sale }, { status: "renting" });
}
