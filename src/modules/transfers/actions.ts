import { randomUUID } from "node:crypto";
import { assertWarehouseAccess, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { beijingDate } from "@/modules/dashboard/period";
import { commit, conflict, invalid, keyed, machineIds, note, object, text, type Payload } from "@/modules/inventory/action-support";
import { closeRecord, statusEvent, type Inspection } from "@/modules/inventory/inspection";
import { targetWarehouses, transferDetail, transferMachines } from "./read";
import type { TransferAction, TransferBatch, TransferOrder, TransferPreview, TransferReceipt, TransferStatus } from "./types";

function selection(body: Payload, preview: boolean) {
  if (preview && body.batches === undefined) return { ids: machineIds(body.inventoryIds, 200), sources: new Map<string, string>() };
  if (body.inventoryIds !== undefined || !Array.isArray(body.batches) || !body.batches.length || body.batches.length > 50) {
    invalid("请按来源仓分组，每次最多提交 50 批", "batches");
  }
  const sources = new Map<string, string>();
  for (const batch of body.batches) {
    if (!object(batch) || !text(batch.sourceWarehouseId)) invalid("请选择有效的来源仓", "sourceWarehouseId");
    for (const id of machineIds(batch.inventoryIds, 200)) {
      if (sources.has(id)) invalid("同一台设备只能调拨一次", "inventoryIds");
      sources.set(id, text(batch.sourceWarehouseId));
    }
  }
  return { ids: machineIds([...sources.keys()], 200), sources };
}

function checkSelection(user: SessionUser, body: Payload, selected: ReturnType<typeof selection>): TransferPreview {
  const { items } = transferMachines(user, selected.ids, selected.sources);
  const groups = new Map<string, TransferBatch>();
  for (const item of items) {
    const sourceWarehouseId = item.sourceWarehouseId;
    if (!sourceWarehouseId) continue;
    const group = groups.get(sourceWarehouseId) ?? { sourceWarehouseId, inventoryIds: [] };
    group.inventoryIds.push(item.id);
    groups.set(sourceWarehouseId, group);
  }
  if (groups.size > 50) invalid("每次最多调拨 50 个来源仓", "batches");
  const targets = targetWarehouses(new Set(groups.keys()));
  const target = text(body.targetWarehouseId);
  if (target && !targets.some(row => row.id === target)) invalid("目标仓须启用且与所有来源仓不同", "targetWarehouseId");
  const revisions = Object.fromEntries(items.filter(item => item.eligible).map(item => [item.id, item.revision]));
  return { items, count: items.length, batches: [...groups.values()], revisions, targets };
}

function create(user: SessionUser, body: Payload, selection: ReturnType<typeof checkSelection>): TransferReceipt {
  const blocked = selection.items.filter(item => !item.eligible || keyed(body.revisions, item.id) !== item.revision)
    .map(item => ({ id: item.id, sn: item.sn || undefined, reason: item.reason || "设备资料已变化，请重新核对" }));
  if (blocked.length) conflict("调拨设备存在冲突，请移除受限项后重新核对", blocked);
  const target = text(body.targetWarehouseId);
  if (!target) invalid("请选择目标仓", "targetWarehouseId");
  const remark = note(body.remark, "调拨备注") || null;
  const now = new Date();
  const stamp = now.toISOString();
  const prefix = `TR${beijingDate(now).replaceAll("-", "")}`;
  const start = db.prepare<[string], number>(`SELECT COALESCE(MAX(CAST(substr(transferNo,11) AS INTEGER)),0)+1
    FROM transfers WHERE transferNo GLOB ?`).pluck().get(`${prefix}[0-9]*`)!;
  const insertOrder = db.prepare(`INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,remark,createdBy,createdAt,updatedAt)
    VALUES (?,?,?,?,'pending',?,?,?,?)`);
  const insertItem = db.prepare(`INSERT INTO transfer_items(id,transferId,inventoryId,sn,status,createdAt,updatedAt)
    VALUES (?,?,?,?,'pending',?,?)`);
  const serials = new Map(selection.items.map(item => [item.id, item.sn]));
  const transfers = selection.batches.map((batch, index) => {
    const id = randomUUID();
    const transferNo = prefix + String(start + index).padStart(4, "0");
    insertOrder.run(id, transferNo, batch.sourceWarehouseId, target, remark, user.id, stamp, stamp);
    for (const inventoryId of batch.inventoryIds) insertItem.run(randomUUID(), id, inventoryId, serials.get(inventoryId), stamp, stamp);
    return transferDetail(user, id);
  });
  return { transfers, inventoryIds: selection.items.map(item => item.id) };
}

export function submitTransfer(user: SessionUser, body: Payload) {
  if (body.action !== "preview" && body.action !== "create") invalid("请选择预检或提交调拨申请", "action");
  const preview = body.action === "preview";
  const selected = selection(body, preview);
  if (preview) return db.transaction(() => checkSelection(user, body, selected))();
  return commit(user, "transfer", "transfer:create", body, () => create(user, body, checkSelection(user, body, selected)), current => {
    for (const id of new Set(selected.sources.values())) assertWarehouseAccess(current, id);
  });
}

const transitions: Record<TransferAction, TransferStatus> = {
  approve: "approved", reject: "rejected", cancel: "cancelled", start_transit: "in_transit", complete: "completed",
};

function verifyOrder(user: SessionUser, order: TransferOrder) {
  const ids = machineIds(order.items.map(row => row.inventoryId), 200);
  const sources = new Map(ids.map(id => [id, order.sourceWarehouseId]));
  const { machines, items } = transferMachines(user, ids, sources, order.id);
  const blocked = items.filter((item, index) => !item.eligible || item.sn !== order.items[index].sn)
    .map(item => ({ id: item.id, sn: item.sn || undefined, reason: item.reason || "设备 SN 已变化" }));
  if (blocked.length) conflict("调拨设备已变化，请核对原单", blocked);
  const active = db.prepare(`SELECT id FROM warehouses WHERE id IN (?,?) AND status='active'`)
    .all(order.sourceWarehouseId, order.targetWarehouseId);
  if (active.length !== 2) conflict("来源仓或目标仓已变化，请重新核对");
  return machines;
}

function recordMovement(order: TransferOrder, entry: Inspection, receiving: boolean, actor: string, now: string) {
  const { row, current } = entry;
  const { sourceWarehouseId, targetWarehouseId } = order;
  if (receiving) {
    if (current) {
      const result = "调拨签收并恢复普通在库";
      closeRecord(current, actor, now, result, "transfer", order.id);
      statusEvent(entry, actor, now, {
        type: "custom_status_end", referenceType: "transfer", referenceId: order.id,
        next: "in_stock", note: result, snapshot: { statusRecord: current },
      });
    }
    const updated = db.prepare(`UPDATE inventory SET warehouseId=?,status='in_stock',currentStatusRecordId=NULL,updatedAt=?
      WHERE id=? AND warehouseId=? AND status=? AND currentStatusRecordId IS ? AND deleted=0`)
      .run(targetWarehouseId, now, row.id, sourceWarehouseId, row.status, row.currentStatusRecordId);
    if (updated.changes !== 1) conflict("设备所属仓库或状态已变化");
  }
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,movementType,
    referenceType,referenceId,actorId,note,createdAt) VALUES (?,?,?,?,?,?,'transfer',?,?,?,?)`)
    .run(randomUUID(), row.id, receiving ? targetWarehouseId : sourceWarehouseId, sourceWarehouseId, targetWarehouseId,
      receiving ? "transfer_in" : "transfer_out", order.id, actor, receiving ? "调拨签收入库" : "调拨发运出库", now);
}

export function advanceTransfer(user: SessionUser, body: Payload) {
  const id = text(body.id);
  const action = text(body.action) as TransferAction;
  if (!id || !Object.hasOwn(transitions, action)) invalid("请指定有效的调拨单和操作");
  return commit(user, "admin", `transfer:${action}`, body, () => {
    const order = transferDetail(user, id);
    if (order.revision !== body.expectedRevision || !order.actions.includes(action)) conflict("调拨单已变化，请重新核对");
    const machines = action === "cancel" || action === "reject" ? [] : verifyOrder(user, order).values();
    const now = new Date().toISOString();
    const next = transitions[action];
    // Close the reservation before changing inventory. The database rejects stock changes on open transfers.
    const result = db.prepare(`UPDATE transfers SET status=@next,updatedAt=@now,
      approvedBy=CASE WHEN @next='approved' THEN @actor ELSE approvedBy END,
      approvedAt=CASE WHEN @next='approved' THEN @now ELSE approvedAt END,
      completedAt=CASE WHEN @next='completed' THEN @now ELSE completedAt END WHERE id=@id AND status=@previous`)
      .run({ id, now, next, actor: user.id, previous: order.status });
    if (result.changes !== 1) conflict("调拨单状态已变化");
    const updated = db.prepare("UPDATE transfer_items SET status=?,updatedAt=? WHERE transferId=?").run(next, now, id);
    if (updated.changes !== order.itemCount) conflict("调拨明细已变化，请核对原单");
    if (action === "start_transit" || action === "complete") {
      for (const entry of machines) recordMovement(order, entry, action === "complete", user.id, now);
    }
    return transferDetail(user, id);
  });
}
