import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { OperationError } from "@/lib/operation";
import { timelineMovements, timelineOrder } from "@/modules/inventory/events";
import { newVersion } from "./channels";
import { conflict, invalid, mutate, object, parse, text, timestamp, type Data } from "@/lib/trade";
import { saleById } from "./records";
import type { SaleReceipt, SalesDetail } from "./types";

type Registration = Data & { id: string; warehouseId: string; locationType: string; closedAt: string; closedBy: string };
type Closure = { warehouseId: string; actorId: string; createdAt: string; snapshot: string };
type Original = {
  status: string; sn: string; warehouseId: string; movementType: string; referenceId: string; referenceType: string;
  statusFrom: string | null; currentStatusRecordId: string | null; warehouseStatus: string | null;
};

// The original sale may predate statusFrom. Reopen a registration only when
// its closure, archived snapshot and current warehouse still agree.
function originalRegistration(inventoryId: string, original: Original, saleId: string) {
  const rows = db.prepare<[string, string], Registration>(`SELECT * FROM inventory_status_records WHERE inventoryId=?
    AND (closedAt IS NULL OR (closingReferenceType='sales_record' AND closingReferenceId=?))`).all(inventoryId, saleId);
  const closures = db.prepare<[string, string], Closure>(`SELECT warehouseId,actorId,createdAt,snapshot FROM inventory_movements
    WHERE inventoryId=? AND movementType='custom_status_end' AND referenceType='sales_record' AND referenceId=?`).all(inventoryId, saleId);
  if (!rows.length && !closures.length && (!original.statusFrom || original.statusFrom === "in_stock")) return;
  const reason = `${original.sn} 的原状态记录与销售流水不一致，请核实后办理`;
  if (rows.length !== 1 || closures.length !== 1 || (original.statusFrom && original.statusFrom !== "custom")) conflict(reason);
  const [row] = rows;
  const [closure] = closures;
  if (row.warehouseId !== original.warehouseId || closure.warehouseId !== row.warehouseId || !row.closedAt
    || row.closedAt !== closure.createdAt || row.closedBy !== closure.actorId) conflict(reason);
  const snapshot = parse(closure.snapshot);
  const source = object(snapshot) ? snapshot.statusRecord : null;
  const originalKeys = ["id", "inventoryId", "warehouseId", "definitionId", "definitionSnapshot", "locationType", "location",
    "responsiblePerson", "allowSales", "allowRentals", "allowTransfers", "allowSupplierReturns"];
  if (!object(source) || originalKeys.some(key => source[key] !== row[key])) conflict(reason);
  return row;
}

function cancellationPlan({ order, expected }: ReturnType<typeof saleById>) {
  if (order.status !== "completed") conflict("销售单已撤销或状态发生变化");
  if (order.transactionType === "rental_buyout") conflict("租赁买断请从租赁订单办理专用撤销");
  const afterSale = db.prepare<[string], string>(`SELECT afterSaleNo FROM after_sale_records WHERE salesRecordId=?
    AND deleted=0 AND status<>'cancelled' LIMIT 1`).pluck().get(order.id);
  if (afterSale || order.exchangeQuantity) conflict(`该单已关联售后${afterSale ? ` ${afterSale}` : ""}，无法撤销`);
  if (db.prepare("SELECT 1 FROM return_receipts WHERE salesRecordId=?").get(order.id)) conflict("该单已关联退货入库凭证");
  if (db.prepare("SELECT 1 FROM rental_records WHERE salesRecordId=? AND deleted=0 AND status<>'cancelled'").get(order.id)) {
    conflict("该单已关联租赁业务");
  }
  if (!order.quantity || order.quantity !== expected) conflict("销售单设备明细不完整，请核对原始单据");
  const latest = db.prepare<[string], Original>(`SELECT i.status,i.sn,i.warehouseId,i.currentStatusRecordId,
    w.status AS warehouseStatus,m.movementType,m.referenceType,m.referenceId,m.statusFrom FROM inventory i
    LEFT JOIN warehouses w ON w.id=i.warehouseId
    LEFT JOIN inventory_movements m ON m.rowid=(SELECT rowid FROM inventory_movements WHERE inventoryId=i.id ORDER BY rowid DESC LIMIT 1)
    WHERE i.id=? AND i.deleted=0`);
  return order.items.map(({ inventoryId, sn, warehouseId }, itemIndex) => {
    const original = latest.get(inventoryId);
    if (!original || original.status !== "sold" || original.sn !== sn || original.currentStatusRecordId
      || (warehouseId && original.warehouseId !== warehouseId) || original.movementType !== "sale"
      || original.referenceType !== "sales_record" || original.referenceId !== order.id) {
      conflict(`${sn} 的状态已变化或已有后续业务，无法撤销`, { inventoryId, itemIndex });
    }
    if (original.warehouseStatus !== "active") {
      conflict(`${sn} 的原仓库已停用或不存在，请先恢复原仓库再撤销`, { inventoryId, itemIndex });
    }
    const registration = originalRegistration(inventoryId, original, order.id);
    return { inventoryId, sn, warehouseId: original.warehouseId, registration };
  });
}

export function detail(id: string): SalesDetail {
  return db.transaction(() => {
    const sale = saleById(id);
    const { order } = sale;
    let cancelBlocked = "";
    try { cancellationPlan(sale); }
    catch (error) {
      if (!(error instanceof OperationError) || error.status !== 409) throw error;
      cancelBlocked = error.message;
    }
    const afterSales = db.prepare<[string], SalesDetail["afterSales"][number]>(`SELECT a.id,a.afterSaleNo,a.sn,a.status,a.resolutionType,
      COALESCE(i.sn,a.reservedReplacementSn,'') AS replacementSn FROM after_sale_records a
      LEFT JOIN inventory i ON i.id=a.replacementInventoryId WHERE a.salesRecordId=? AND a.deleted=0 ORDER BY a.createdAt,a.id`).all(id);
    const movements = db.prepare<[string], SalesDetail["movements"][number]>(`SELECT m.id,m.inventoryId,COALESCE(m.sn,'') AS sn,
      m.movementType,m.eventTime AS createdAt,COALESCE(m.note,'') AS note,COALESCE(NULLIF(u.realName,''),u.username,'未记录') AS actorName,
      COALESCE(w.name,w.warehouseName,'') AS fromWarehouseName,COALESCE(t.name,t.warehouseName,'') AS toWarehouseName
      FROM ${timelineMovements} m LEFT JOIN users u ON u.id=m.actorId LEFT JOIN warehouses w ON w.id=m.fromWarehouseId
      LEFT JOIN warehouses t ON t.id=m.toWarehouseId WHERE m.inventoryId IN (SELECT value FROM json_each(?))
      ORDER BY ${timelineOrder}`).all(JSON.stringify(order.items.map(item => item.inventoryId)));
    return { order, cancelBlocked, afterSales, movements };
  })();
}

export function cancelSale(actor: string, input: unknown): SaleReceipt {
  return mutate(actor, "sales:cancel", input, body => {
    const id = text(body.id);
    const reason = text(body.reason);
    if (!id || body.action !== "cancel") invalid("请指定要撤销的销售单");
    if (!reason) invalid("请输入整单撤销原因");
    const sale = saleById(id);
    const { order, channelId } = sale;
    const plan = cancellationPlan(sale);
    const now = timestamp();
    const reopen = db.prepare(`UPDATE inventory_status_records SET closedAt=NULL,closedBy=NULL,resultNote=NULL,
      closingReferenceType=NULL,closingReferenceId=NULL WHERE id=? AND inventoryId=? AND closedAt IS NOT NULL
      AND closingReferenceType='sales_record' AND closingReferenceId=?`);
    const restore = db.prepare(`UPDATE inventory SET status=?,currentStatusRecordId=?,soldDate=NULL,sellingPrice=NULL,
      saleChannel=NULL,saleOrderNo=NULL,profit=NULL,updatedAt=? WHERE id=? AND status='sold' AND currentStatusRecordId IS NULL AND deleted=0`);
    const event = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,toWarehouseId,movementType,
      referenceType,referenceId,actorId,note,statusFrom,statusTo,snapshot,createdAt)
      VALUES (?,?,?,?,'sale_cancel','sales_record',?,?,?,'sold',?,?,?)`);
    for (const { inventoryId, sn, warehouseId, registration } of plan) {
      if (registration && reopen.run(registration.id, inventoryId, id).changes !== 1) conflict(`${sn} 的原登记已变化`);
      const status = registration ? "custom" : "in_stock";
      if (restore.run(status, registration?.id ?? null, now, inventoryId).changes !== 1) conflict(`${sn} 的库存状态已变化`);
      event.run(`movement_${randomUUID()}`, inventoryId, warehouseId, registration?.locationType === "external" ? null : warehouseId,
        id, actor, reason, status, registration ? JSON.stringify({ sn, restoredRecord: registration }) : null, now);
    }
    const changed = db.prepare(`UPDATE sales_records SET status='cancelled',cancelledAt=?,cancelledBy=?,cancelReason=?
      WHERE id=? AND deleted=0 AND COALESCE(NULLIF(status,''),'completed')='completed'`).run(now, actor, reason, id);
    if (changed.changes !== 1) conflict("销售单状态已变化");
    db.prepare(`UPDATE sales_channels SET usageCount=MAX(0,usageCount-?),updatedAt=${newVersion}
      WHERE ${channelId ? "id" : "channelName"}=?`).run(order.quantity, channelId || order.saleChannel);
    return { id, recordNo: order.recordNo, saleOrderNo: order.saleOrderNo, saleChannel: order.saleChannel, status: "cancelled",
      totalQuantity: order.quantity, totalAmount: order.amount, totalCost: order.cost, totalProfit: order.profit };
  });
}
