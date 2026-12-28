import { createHash, randomUUID } from "node:crypto";
import db from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { beijingDate } from "@/modules/dashboard/period";
import { mergeManualSKUOptions } from "../../../scripts/sku-catalog/manual-options.cjs";
import { checkConflicts } from "./conflicts";
import { object, purchaseHeader, purchaseLines, PurchaseError, rowError, text, type Payload, type PurchaseLine } from "./validation";

export type PurchaseReceipt = { id: string; purchaseNo: string; revision: number; itemIds: string[]; inventoryIds: string[] };
type ReceiptRow = { actorId: string; action: string; requestHash: string; result: string };
type Method = "POST" | "PATCH" | "DELETE";
type Order = { id: string; purchaseNo: string; revision: number };
type Draft = Order & { isInbounded: number; deleted: number };

function requestDigest(method: Method, id: string, body: Payload) {
  // Preserve array order (it defines linePosition), ignoring JSON object key order.
  const canonical = JSON.stringify([method, id, body], (_, value) => object(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return createHash("sha256").update(canonical).digest("hex");
}

function newOrder(now: Date): Order {
  const prefix = "CG" + beijingDate(now).replaceAll("-", "");
  const next = db.prepare<{ prefix: string }, { sequence: number }>(`
    SELECT COALESCE(MAX(CAST(substr(purchaseNo, length(@prefix) + 1) AS INTEGER)), 0) + 1 AS sequence
    FROM purchase_orders WHERE purchaseNo GLOB @prefix || '[0-9]*'
  `).get({ prefix })!;
  return { id: `po_${randomUUID()}`, purchaseNo: prefix + String(next.sequence).padStart(3, "0"), revision: 1 };
}

function changed(order: Order): never {
  throw new PurchaseError("采购单已被修改、入库或删除，请重新核对", {
    kind: "revision_conflict", id: order.id, revision: order.revision,
  }, 409, "REVISION_CONFLICT");
}

function currentDraft(id: string, expected: unknown): Order {
  if (!id) throw new PurchaseError("请指定采购单");
  if (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 1) throw new PurchaseError("请提供有效的采购单版本");
  const row = db.prepare<[string], Draft>(
    "SELECT id, purchaseNo, revision, isInbounded, deleted FROM purchase_orders WHERE id = ?",
  ).get(id);
  if (!row) throw new PurchaseError("采购单不存在", undefined, 404, "NOT_FOUND");
  if (row.deleted || row.isInbounded || row.revision !== expected) changed(row);
  return { id: row.id, purchaseNo: row.purchaseNo, revision: expected + 1 };
}

function removeDraft(order: Order, now: string): PurchaseReceipt {
  const result = db.prepare(`
    UPDATE purchase_orders SET deleted = 1, revision = revision + 1, updatedAt = ?
    WHERE id = ? AND deleted = 0 AND isInbounded = 0 AND revision = ?
  `).run(now, order.id, order.revision - 1);
  if (result.changes !== 1) changed(order);
  db.prepare("UPDATE purchase_items SET deleted = 1 WHERE purchaseOrderId = ? AND deleted = 0").run(order.id);
  return { ...order, itemIds: [], inventoryIds: [] };
}

function saveHeader(order: Order, header: ReturnType<typeof purchaseHeader>, items: PurchaseLine[], inbound: boolean, actorId: string, now: string) {
  // Older drafts can carry sub-cent precision. Keep it on edits, but sum ordinary currency in cents.
  const inCents = items.every(({ purchasePrice }) => Math.round(purchasePrice * 100) / 100 === purchasePrice);
  const totalAmount = inCents
    ? items.reduce((sum, row) => sum + Math.round(row.purchasePrice * 100), 0) / 100
    : items.reduce((sum, row) => sum + row.purchasePrice, 0);
  if (!Number.isFinite(totalAmount) || totalAmount > Number.MAX_SAFE_INTEGER / 100) throw new PurchaseError("采购总金额超出有效范围");
  const fields = { ...order, ...header, now, totalAmount, totalQuantity: items.length, inbound: Number(inbound) };
  if (order.revision === 1) {
    db.prepare(`
      INSERT INTO purchase_orders (id, purchaseNo, supplierOrderNo, supplierId, supplierName, purchaseDate, warehouseId,
        purchasedBy, totalAmount, totalQuantity, isInbounded, remark, createdBy, createdAt, updatedAt, revision)
      VALUES (@id, @purchaseNo, @supplierOrderNo, @supplierId, @supplierName, @purchaseDate, @warehouseId,
        @purchasedBy, @totalAmount, @totalQuantity, @inbound, @remark, @actorId, @now, @now, @revision)
    `).run({ ...fields, actorId });
    return;
  }
  const result = db.prepare(`
    UPDATE purchase_orders SET supplierOrderNo = @supplierOrderNo, supplierId = @supplierId, supplierName = @supplierName,
      purchaseDate = @purchaseDate, warehouseId = @warehouseId, purchasedBy = @purchasedBy, totalAmount = @totalAmount,
      totalQuantity = @totalQuantity, isInbounded = @inbound, remark = @remark, updatedAt = @now, revision = @revision
    WHERE id = @id AND revision = @revision - 1 AND deleted = 0 AND isInbounded = 0
  `).run(fields);
  if (result.changes !== 1) changed(order);
}

function saveItems(order: Order, items: PurchaseLine[], actorId: string, now: string) {
  if (order.revision > 1) {
    // Free only the reused numbers before assigning their final order. Historical
    // numbers stay reserved even when their owners were removed from a draft.
    const kept = JSON.stringify(items.map(row => row.id).filter(Boolean));
    db.prepare(`UPDATE purchase_items SET deleted = 1 WHERE purchaseOrderId = ? AND deleted = 0
      AND id NOT IN (SELECT value FROM json_each(?))`).run(order.id, kept);
    db.prepare("UPDATE purchase_items SET itemNumber = NULL WHERE purchaseOrderId = ? AND deleted = 0").run(order.id);
  }
  const save = db.prepare(`
    INSERT INTO purchase_items (id, purchaseOrderId, productType, brand, model, year, cpu, ram, gpu, storage, screen,
      color, touchScreen, sn, itemNumber, purchasePrice, remark, skuRemark, skuId, manualSkuId, recordedBy, createdAt, linePosition)
    VALUES (@id, @orderId, @productType, @brand, @model, @year, @cpu, @ram, @gpu, @storage, @screen,
      @color, @touchScreen, @sn, @itemNumber, @purchasePrice, @remark, @skuRemark, @skuId, @manualSkuId, @actorId, @now, @linePosition)
    ON CONFLICT(id) DO UPDATE SET productType = @productType, brand = @brand, model = @model, year = @year, cpu = @cpu,
      ram = @ram, gpu = @gpu, storage = @storage, screen = @screen, color = @color, touchScreen = @touchScreen,
      sn = @sn, itemNumber = @itemNumber, purchasePrice = @purchasePrice, remark = @remark, skuRemark = @skuRemark,
      skuId = @skuId, manualSkuId = @manualSkuId, linePosition = @linePosition
    WHERE purchase_items.purchaseOrderId = @orderId AND purchase_items.deleted = 0
  `);
  return items.map(item => {
    const id = item.id || `pi_${randomUUID()}`;
    const result = save.run({ ...item, id, orderId: order.id, actorId, now, sn: item.sn || `__draft_${id}` });
    if (result.changes !== 1) changed(order);
    return id;
  });
}

function receive(order: Order, items: PurchaseLine[], itemIds: string[], actorId: string, now: string) {
  const stock = db.prepare(`
    INSERT INTO inventory (id, purchaseOrderId, purchaseItemId, warehouseId, sn, productType, brand, model, year, cpu, ram,
      gpu, storage, screen, color, touchScreen, purchasePrice, itemNumber, supplierId, supplierName, status, inboundDate,
      remark, skuRemark, createdAt, updatedAt, manualSkuId)
    SELECT @inventoryId, po.id, pi.id, po.warehouseId, pi.sn, pi.productType, pi.brand, pi.model, pi.year, pi.cpu, pi.ram,
      pi.gpu, pi.storage, pi.screen, pi.color, pi.touchScreen, pi.purchasePrice, pi.itemNumber, po.supplierId, po.supplierName,
      'in_stock', po.purchaseDate, pi.remark, pi.skuRemark, @now, @now, pi.manualSkuId
    FROM purchase_items pi JOIN purchase_orders po ON po.id = pi.purchaseOrderId
    WHERE pi.id = @itemId AND po.id = @orderId AND pi.deleted = 0 AND po.isInbounded = 1 AND po.deleted = 0
  `);
  const movement = db.prepare(`
    INSERT INTO inventory_movements(id, inventoryId, warehouseId, toWarehouseId, movementType, referenceType, referenceId, actorId, createdAt)
    SELECT ?, id, warehouseId, warehouseId, 'purchase_in', 'purchase_order', purchaseOrderId, ?, ? FROM inventory WHERE id = ?
  `);
  return items.map((item, index) => {
    const inventoryId = `inv_${randomUUID()}`;
    const result = stock.run({ inventoryId, now, orderId: order.id, itemId: itemIds[index] });
    if (result.changes !== 1) changed(order);
    if (movement.run(`movement_${randomUUID()}`, actorId, now, inventoryId).changes !== 1) changed(order);
    if (item.manualSkuId) {
      try {
        mergeManualSKUOptions(db, item, actorId, now);
      } catch (error) {
        if (error instanceof Error && error.message.includes("配置选项已满")) rowError(index, "manualSkuId", "手工 SKU 配置选项已满");
        throw error;
      }
    }
    return inventoryId;
  });
}

function saveOrder(order: Order, body: Payload, actorId: string, inbound: boolean, now: string): PurchaseReceipt {
  const header = purchaseHeader(body, actorId);
  const previous = db.prepare<[string], { id: string; manualSkuId: string | null }>(
    "SELECT id, manualSkuId FROM purchase_items WHERE purchaseOrderId = ? AND deleted = 0",
  ).all(order.id);
  const items = purchaseLines(body.items, new Map(previous.map(row => [row.id, row.manualSkuId])), inbound);
  checkConflicts(items, order.id);
  saveHeader(order, header, items, inbound, actorId, now);
  const itemIds = saveItems(order, items, actorId, now);
  const inventoryIds = inbound ? receive(order, items, itemIds, actorId, now) : [];
  return { ...order, itemIds, inventoryIds };
}

export function writePurchase(method: Method, input: unknown, actorId: string, deleteId?: string | null) {
  if (!object(input)) throw new PurchaseError("采购单数据格式无效");
  const operationId = text(input.operationId);
  if (!operationId || operationId.length > 160) throw new PurchaseError("请提供有效的操作标识");
  const id = method === "DELETE" ? text(deleteId) : text(input.id);
  if (method === "POST" && id) throw new PurchaseError("编辑已有采购单须提供原单版本");
  const status = method === "POST" ? input.status : input.action;
  const inbound = status === (method === "POST" ? "completed" : "inbound");
  if (method !== "DELETE" && !inbound && status !== "draft") throw new PurchaseError("采购操作无效");
  const action = `purchase:${method}:${method === "DELETE" ? "remove" : status}`;
  const requestHash = requestDigest(method, id, input);
  return db.transaction(() => {
    const active = db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(actorId);
    if (!active) throw new AuthError("FORBIDDEN", "当前账号无法办理采购");
    // Consult committed receipts before the draft version. A successful operation
    // may have advanced (or removed) the draft before the client saw a response.
    const prior = db.prepare<[string], ReceiptRow>(
      "SELECT actorId, action, requestHash, result FROM operation_receipts WHERE operationId = ?",
    ).get(operationId);
    if (prior) {
      if (prior.actorId !== actorId || prior.action !== action || prior.requestHash !== requestHash) {
        throw new PurchaseError("此操作标识已用于其他请求，请重新核对单据", { kind: "operation_conflict" }, 409, "OPERATION_CONFLICT");
      }
      return JSON.parse(prior.result) as PurchaseReceipt;
    }
    const instant = new Date();
    const now = instant.toISOString().replace("T", " ").slice(0, 19);
    const order = method === "POST" ? newOrder(instant) : currentDraft(id, input.expectedRevision);
    const result = method === "DELETE" ? removeDraft(order, now) : saveOrder(order, input, actorId, inbound, now);
    db.prepare(`INSERT INTO operation_receipts(operationId, actorId, action, requestHash, result)
      VALUES (?, ?, ?, ?, ?)`).run(operationId, actorId, action, requestHash, JSON.stringify(result));
    return result;
  }).immediate();
}
