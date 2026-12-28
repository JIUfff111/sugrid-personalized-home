import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, displayTime, invalid, mutate, object, text, timestamp } from "@/lib/trade";
import { blocked, stockById, type Stock } from "@/modules/inventory/candidates";
import { returnById } from "./read";

function nextNumber(now: string) {
  const prefix = `RT${displayTime(now).slice(0, 10).replaceAll("-", "")}`;
  const next = db.prepare<[string, string], number>(`SELECT COALESCE(MAX(CAST(substr(returnNo,length(?) + 1) AS INTEGER)),0)+1
    FROM return_orders WHERE returnNo GLOB ? || '[0-9]*'`).pluck().get(prefix, prefix)!;
  return prefix + String(next).padStart(3, "0");
}

function snapshot(row: Stock) {
  const { id, sn, itemNumber, productType, brand, model, year, cpu, ram, storage, screen, gpu, touchScreen, color,
    purchaseOrderId, purchaseItemId, purchaseOrderNo, purchasePrice, supplierName, warehouseId, warehouseName } = row;
  return { inventoryId: id, sn, itemNumber, productType, brand, model, year, cpu, ram, storage, screen, gpu, touchScreen, color,
    purchaseOrderId, purchaseItemId, purchaseOrderNo, purchasePrice, supplierName, warehouseId, warehouseName };
}

export function createReturn(actor: string, input: unknown) {
  return mutate(actor, "returns:create", input, body => {
    const reason = text(body.returnReason);
    const amount = body.refundAmount;
    if (!reason) invalid("请选择退货原因");
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100
      || Math.round(amount * 100) / 100 !== amount) invalid("请输入非负退款金额，最多两位小数");
    if (!Array.isArray(body.inventoryIds) || !body.inventoryIds.length) invalid("请至少选择一台设备");
    const ids = body.inventoryIds.map(text);
    if (ids.includes("") || new Set(ids).size !== ids.length) invalid("所选设备存在重复或缺失");
    const rows = stockById(ids, "supplierReturn");
    const first = rows.get(ids[0]);
    if (!first) conflict("所选设备已不存在，请重新核对");
    if (body.supplierId !== undefined && body.supplierId !== first.supplierId) conflict("采购供应商已变化，请重新核对");
    const expected = body.expected;
    const items = ids.map((id, index) => {
      const row = rows.get(id);
      if (!row) conflict(`第 ${index + 1} 台设备已不存在`);
      if (row.reason) conflict(`${row.sn} ${blocked(row)}`);
      if (row.supplierId !== first.supplierId) invalid(`${row.sn} 属于其他供应商，请分单退货`);
      if (expected !== undefined) {
        const line = Array.isArray(expected) && expected[index];
        if (!object(line) || line.id !== id || line.sn !== row.sn || line.warehouseId !== row.warehouseId
          || line.purchaseOrderId !== row.purchaseOrderId || line.purchasePrice !== row.purchasePrice) {
          conflict(`第 ${index + 1} 台设备的序列号、仓库或采购信息已变化，请移除后重新选择`);
        }
      }
      return snapshot(row);
    });
    const now = timestamp();
    const id = `return_${randomUUID()}`;
    const number = nextNumber(now);
    db.prepare(`INSERT INTO return_orders(id,returnNo,items,purchaseOrderId,purchaseOrderNo,supplierId,supplierName,
      returnReason,returnDescription,refundAmount,status,createdBy,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,'returning',?,?,?)`)
      .run(id, number, JSON.stringify(items), first.purchaseOrderId, first.purchaseOrderNo, first.supplierId, first.supplierName,
        reason, text(body.returnDescription) || null, amount, actor, now, now);
    const start = db.prepare("UPDATE inventory SET status='returning',updatedAt=? WHERE id=? AND deleted=0 AND status IN ('in_stock','custom')");
    const event = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId,
      actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,'supplier_return_request','return_order',?,?,?,?,'returning',?)`);
    for (const row of rows.values()) {
      if (start.run(now, row.id).changes !== 1) conflict(`${row.sn} 状态已变化`);
      event.run(randomUUID(), row.id, row.warehouseId, id, actor, reason, row.status, now);
    }
    return returnById(id);
  });
}

export function completeReturn(actor: string, input: unknown) {
  return mutate(actor, "returns:complete", input, body => {
    const id = text(body.id);
    if (body.action !== "complete" || !id) invalid("请指定需要完成的退货单");
    const order = returnById(id);
    if (order.status !== "returning") conflict("此退货单已处理，请刷新核对");
    if (!order.items.length) conflict("退货单缺少设备明细，请核对原单");
    const now = timestamp();
    const rows = stockById(order.items.map(line => line.inventoryId), "supplierReturn");
    const close = db.prepare(`UPDATE inventory_status_records SET closedAt=?,closedBy=?,resultNote='供应商退货完成',
      closingReferenceType='return_order',closingReferenceId=? WHERE id=? AND inventoryId=? AND closedAt IS NULL`);
    const finish = db.prepare(`UPDATE inventory SET status='returned',currentStatusRecordId=NULL,updatedAt=?
      WHERE id=? AND deleted=0 AND status='returning'`);
    const event = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,movementType,referenceType,
      referenceId,actorId,note,statusFrom,statusTo,createdAt) VALUES (?,?,?,?,'supplier_return','return_order',?,?,?,'returning','returned',?)`);
    for (const line of order.items) {
      const row = rows.get(line.inventoryId);
      if (!row || row.place !== "returning" || row.supplierId !== order.supplierId || row.sn !== line.sn
        || (line.warehouseId && row.warehouseId !== line.warehouseId)) conflict(`${line.sn || "原设备"} 与退货单不符，请重新核对`);
      if (row.currentStatusRecordId && close.run(now, actor, id, row.currentStatusRecordId, row.id).changes !== 1) {
        conflict(`${row.sn} 的状态登记已变化`);
      }
      if (finish.run(now, row.id).changes !== 1) conflict(`${row.sn} 已被处理`);
      event.run(randomUUID(), row.id, row.warehouseId, row.warehouseId, id, actor, order.returnReason, now);
    }
    const result = db.prepare(`UPDATE return_orders SET status='completed',completedAt=?,updatedAt=?
      WHERE id=? AND deleted=0 AND status='returning'`).run(now, now, id);
    if (result.changes !== 1) conflict("退货单已发生变化");
    return returnById(id);
  });
}
