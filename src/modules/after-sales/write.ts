import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { documentNumber } from "@/lib/document-number";
import { conflict, displayTime, inputText, invalid, mutate, text, timestamp, type Data } from "@/lib/trade";
import { endStorage, move, originalSale, updateOriginal, type Activity } from "./events";
import { releaseEvent, reserve, ship } from "./exchange";
import { ticket, type Ticket } from "./read";
import { saleSource, type SaleSource } from "./sources";
import { serviceTypes, type ServiceAction } from "./workflow";

function receipt(ctx: Activity, source: SaleSource, reason: string, note: string, expected: "sold" | "after_sale") {
  const number = documentNumber("SR", displayTime(ctx.now));
  updateOriginal(ctx, source, "in_stock", expected);
  db.prepare(`INSERT INTO return_receipts(id,receiptNo,inventoryId,sn,salesRecordId,warehouseId,purchasePrice,reason,snapshot,
    status,receivedAt,receivedBy,condition,note,createdAt) VALUES (?,?,?,?,?,?,?,?,?,'received',?,?,?,?,?)`)
    .run(randomUUID(), number, source.inventoryId, source.sn, source.salesRecordId, source.warehouseId, source.purchasePrice,
      reason, JSON.stringify({ ...source, afterSaleId: ctx.id }), ctx.now, ctx.actor, reason, note, ctx.now);
  move(ctx, source, "sales_return", `${number} · ${note || "原渠道退款，退货入库"}`, expected);
  return number;
}

export function createTicket(actor: string, input: unknown) {
  return mutate(actor, "service:create", input, body => {
    const inventoryId = text(body.inventoryId);
    const type = text(body.resolutionType);
    if (!inventoryId || !Object.hasOwn(serviceTypes, type)) invalid("请选择已售设备和售后类型");
    const source = saleSource(inventoryId);
    if (source.blocked) conflict(source.blocked);
    if (body.expectedRevision !== source.revision) conflict("原销售或设备信息已变化，请重新选择设备");
    const refund = type === "customer_return";
    if (refund && body.refundConfirmed !== true) invalid("请确认实物已收回、检查合格且已按原渠道退款");
    const issue = inputText(body.issueType, "售后原因", 160);
    const description = inputText(body.issueDescription, "问题描述");
    const incoming = inputText(body.returnTrackingNo, "寄回运单号", 100);
    const note = inputText(body.remark, "备注");
    const ctx = { id: `service_${randomUUID()}`, actor, now: timestamp() };
    const { now, id } = ctx;
    const afterSaleNo = documentNumber("AS", displayTime(now));
    db.prepare(`INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,salesRecordId,saleOrderNo,customerName,customerPhone,
      issueType,issueDescription,resolutionType,status,refundAmount,resolutionNote,resolvedAt,returnTrackingNo,createdBy,createdAt,updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, afterSaleNo, inventoryId, source.sn, source.salesRecordId,
        source.saleOrderNo, inputText(body.customerName, "客户姓名", 100), inputText(body.customerPhone, "联系电话", 50),
        issue, description, type, refund ? "resolved" : "created", source.sellingPrice, note, refund ? now : null,
        incoming || null, actor, now, now);
    if (refund) return { id, afterSaleNo, inventoryId, receiptNo: receipt(ctx, source, issue, note, "sold"), status: "resolved" };
    const updated = db.prepare("UPDATE inventory SET status='after_sale',updatedAt=? WHERE id=? AND status='sold' AND deleted=0").run(now, inventoryId);
    if (updated.changes !== 1) conflict("原机状态已变化");
    move(ctx, source, "after_sale_created", [type === "repair" ? "维修登记" : "换货登记", issue, note].filter(Boolean).join(" · "), "sold");
    return { id, afterSaleNo, inventoryId, status: "created" };
  });
}

function receive(ctx: Activity, item: Ticket, body: Data) {
  const condition = inputText(body.condition, "机器状况", 160);
  const note = inputText(body.note, "核验备注");
  const { id, actor, now } = ctx;
  if (body.action === "receive") {
    if (item.stockStatus && item.stockStatus !== "awaiting_receipt") conflict("此设备已签收或暂存状态异常");
    const result = db.prepare(`INSERT INTO after_sale_stock(id,afterSaleId,afterSaleRecordId,inventoryId,stockStatus,
      receivedAt,receivedBy,condition,note,createdAt,updatedAt) VALUES (?,?,?,?,'stored',?,?,?,?,?,?)
      ON CONFLICT(afterSaleId) DO UPDATE SET stockStatus='stored',receivedAt=excluded.receivedAt,receivedBy=excluded.receivedBy,
        condition=excluded.condition,note=excluded.note,updatedAt=excluded.updatedAt
        WHERE inventoryId=excluded.inventoryId AND stockStatus='awaiting_receipt'`)
      .run(randomUUID(), id, id, item.inventoryId, now, actor, condition, note, now, now);
    if (result.changes !== 1) conflict("原机签收状态已变化");
    db.prepare(`UPDATE after_sale_records SET status='received',receivedAt=?,receivedBy=?,receivedCondition=?,receivedNote=?,
      updatedAt=? WHERE id=?`).run(now, actor, condition, note, now, id);
    move(ctx, item, "after_sale_receive", ["签收暂存", condition, note].filter(Boolean).join(" · "));
    return;
  }
  if (body.condition === undefined && body.note === undefined) invalid("请填写机器状况或核验备注");
  const nextCondition = body.condition === undefined ? item.receivedCondition : condition;
  const nextNote = body.note === undefined ? item.receivedNote : note;
  db.prepare("UPDATE after_sale_stock SET condition=?,note=?,updatedAt=? WHERE id=?").run(nextCondition, nextNote, now, item.stockId);
  db.prepare("UPDATE after_sale_records SET receivedCondition=?,receivedNote=?,updatedAt=? WHERE id=?").run(nextCondition, nextNote, now, id);
  move(ctx, item, "after_sale_condition", [nextCondition, nextNote].filter(Boolean).join(" · ") || "清空核验信息");
}

function progress(ctx: Activity, item: Ticket, body: Data) {
  const note = inputText(body.processingNote, "处理进展");
  const start = body.action === "start_processing";
  if (!start && !note) invalid("请填写本次处理进展");
  db.prepare(`UPDATE after_sale_records SET status='processing',processingAt=COALESCE(processingAt,?),
    processingBy=COALESCE(processingBy,?),processingNote=?,updatedAt=? WHERE id=?`).run(ctx.now, ctx.actor, note, ctx.now, ctx.id);
  move(ctx, item, start ? "after_sale_start_processing" : "after_sale_progress", note || "开始处理");
}

function finish(ctx: Activity, item: Ticket, body: Data) {
  const cancel = body.action === "cancel";
  const refund = body.action === "customer_return";
  const note = inputText(body.resolutionNote, "处理结果");
  if (cancel && item.resolutionType === "exchange" && item.stockStatus === "stored" && body.originalReturnedToCustomer !== true) {
    invalid("取消换货前须确认原机已交还客户。如需更换替换机，请使用解除预留");
  }
  if (refund && body.refundConfirmed !== true) invalid("请确认已验收并按原渠道退款");
  const source = refund ? originalSale(item) : null;
  if (item.stockStatus === "stored") endStorage(ctx, refund ? "restocked" : "released");
  db.prepare(`UPDATE after_sale_records SET status=?,reservedReplacementId=NULL,reservedReplacementSn=NULL,resolvedAt=?,
    resolutionNote=?,updatedAt=?,refundAmount=? WHERE id=?`).run(cancel ? "cancelled" : "resolved", ctx.now, note, ctx.now,
      source?.sellingPrice ?? item.refundAmount, ctx.id);
  if (item.reservedReplacementId) releaseEvent(ctx, item.reservedReplacementId, "取消工单，释放预留");
  if (source) return receipt(ctx, source, item.issueType, note, "after_sale");
  updateOriginal(ctx, item, "sold");
  move(ctx, item, cancel ? "after_sale_cancel" : "after_sale_release", note || (cancel ? "取消售后" : "交还客户"), "after_sale");
}

function restock(ctx: Activity, item: Ticket, body: Data) {
  const condition = inputText(body.condition, "原机检查结果", 160);
  const note = inputText(body.note, "处置备注");
  if (body.passed !== true || !condition) invalid("原机须复检合格并填写结果后才能转入正式库存");
  updateOriginal(ctx, item, "in_stock");
  endStorage(ctx, "restocked");
  db.prepare("UPDATE after_sale_records SET updatedAt=? WHERE id=?").run(ctx.now, ctx.id);
  move(ctx, item, "after_sale_restock", [condition, note].filter(Boolean).join(" · "), "after_sale");
}

export function changeTicket(actor: string, input: unknown) {
  return mutate(actor, "service:update", input, body => {
    const id = text(body.id);
    const action = text(body.action) as ServiceAction;
    if (!id || !action) invalid("请指定工单和操作");
    const item = ticket(id);
    if (body.expectedRevision !== item.revision) conflict("工单已变化，请重新读取后核对");
    if (!item.actions.includes(action)) conflict("当前工单或原机状态无法办理此操作");
    if ((["reserve_exchange", "release_exchange", "ship_exchange"].includes(action) || action === "cancel" && item.reservedReplacementId)
      && body.expectedReplacementInventoryId !== item.reservedReplacementId) conflict("预留已变化，请重新核对替换机");
    const ctx = { actor, id, now: timestamp() };
    let receiptNo: string | undefined;
    switch (action) {
      case "receive": case "update_condition": receive(ctx, item, body); break;
      case "start_processing": case "update_progress": progress(ctx, item, body); break;
      case "reserve_exchange": case "release_exchange": reserve(ctx, item, body); break;
      case "ship_exchange": ship(ctx, item, body); break;
      case "restock": restock(ctx, item, body); break;
      case "cancel": case "repair_complete": case "customer_return": receiptNo = finish(ctx, item, body); break;
    }
    const current = ticket(id);
    return { id, afterSaleNo: item.afterSaleNo, inventoryId: item.inventoryId, status: current.status,
      stockStatus: current.stockStatus, reservedReplacementId: current.reservedReplacementId, receiptNo };
  });
}
