import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, date, inputText, invalid, text, type Data } from "@/lib/trade";
import type { RentalOrder } from "./read";
import { amount, type Context } from "./support";
import type { EntryKind } from "./terms";

export function savePlan(ctx: Context, orderId: string, body: Data) {
  const paymentPlan = text(body.paymentPlan);
  const collectionDate = inputText(body.collectionDate, "约定收款日", 10) || null;
  if (paymentPlan !== "prepaid" && paymentPlan !== "postpaid") invalid("请选择预付或后结");
  if (paymentPlan === "postpaid" && !collectionDate) invalid("后结租单请填写约定收款日");
  if (collectionDate) date(collectionDate, "约定收款日");
  db.prepare(`INSERT INTO rental_order_settlements(id,paymentPlan,collectionDate,createdAt,updatedBy,updatedAt)
    VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET paymentPlan=excluded.paymentPlan,collectionDate=excluded.collectionDate,
    updatedBy=excluded.updatedBy,updatedAt=excluded.updatedAt`).run(orderId, paymentPlan, collectionDate, ctx.now, ctx.actor, ctx.now);
  return { paymentPlan, collectionDate };
}

function validateReversal(order: RentalOrder, entryId: string, reason: string) {
  if (!reason || !entryId) invalid("请指定冲正流水和原因");
  const entry = order.entries.find(row => row.id === entryId);
  if (!entry || entry.reversedAt || entry.kind === "reversal" || entry.kind === "terms") conflict("该流水无法冲正或已经冲正");
  const reduction = entry.kind === "deposit" ? entry.appliedToRentAmount : entry.kind === "payment" ? entry.amount : 0;
  if (order.settlement.paidAmount < reduction || (entry.kind === "adjustment" && order.settlement.dueAmount < entry.amount)) {
    conflict("冲正会产生负余额，请先核对关联退款或调整流水");
  }
}

export function settle(ctx: Context, order: RentalOrder, body: Data) {
  const orderId = order.orderId;
  if (!orderId) invalid("请先补充历史租赁单的客户与经办资料");
  const current = order.settlement;
  const occurredOn = date(text(body.occurredOn) || ctx.today, "发生日期");
  if (occurredOn > ctx.today) invalid("发生日期不能晚于今天");
  const operationId = text(body.operationId);
  const note = inputText(body.action === "settlement_reverse" ? body.reason : body.note, "操作说明", 500);
  if (!current.paymentPlan && body.action !== "settlement_terms") invalid("请先核对本单收款约定");
  const owed = amount(current.outstandingAmount, "待收款");
  let kind: EntryKind;
  let value = 0;
  let applied = 0;
  let retained = 0;
  let refunded = 0;
  let reverses: string | null = null;
  let details: string | null = null;
  switch (body.action) {
    case "settlement_terms": {
      kind = "terms";
      const before = { paymentPlan: current.paymentPlan, collectionDate: current.collectionDate };
      const after = savePlan(ctx, orderId, body);
      if (before.paymentPlan === after.paymentPlan && before.collectionDate === after.collectionDate) invalid("收款约定没有变化");
      details = JSON.stringify({ before, after });
      break;
    }
    case "settlement_payment":
      kind = "payment";
      value = amount(body.amount, "收款金额");
      if (!value || value > owed) conflict("收款金额须大于零且不超过本单待收租金");
      break;
    case "settlement_refund":
      kind = "refund";
      value = amount(body.amount, "退款金额");
      if (!value || !note || value > amount(current.refundDueAmount, "待退款")) invalid("请在待退余额内填写退款金额和说明");
      break;
    case "settlement_adjustment": {
      kind = "adjustment";
      value = amount(body.amount, "租金调整金额", true);
      const due = amount(current.dueAmount, "应收") + value;
      if (!note || !value || due < 0 || !Number.isSafeInteger(due)) invalid("请填写非零调整金额和原因，调整后应收不能为负");
      break;
    }
    case "settlement_deposit":
      kind = "deposit";
      if (current.status === "renting") conflict("全单租赁结束后才能处理剩余押金");
      refunded = amount(body.refundedAmount ?? 0, "退还押金");
      retained = amount(body.retainedAmount ?? 0, "留存押金");
      applied = amount(body.appliedToRentAmount ?? 0, "抵租金额");
      value = refunded + retained + applied;
      if (value <= 0 || value !== amount(current.unhandledDepositAmount, "剩余押金")) invalid("退还、留存、抵租合计须等于剩余押金");
      if (applied > owed || retained && !note) invalid("抵租金额不能超过待收租金，留存押金需填写说明");
      break;
    case "settlement_reverse":
      kind = "reversal";
      reverses = text(body.entryId);
      validateReversal(order, reverses, note);
      break;
    default: invalid("未知的结算操作");
  }
  if (db.prepare("SELECT 1 FROM rental_settlement_entries WHERE operationId=? AND rentalOrderId=?").get(operationId, orderId)) {
    conflict("该操作已登记，请重新核对结算流水");
  }
  const id = randomUUID();
  db.prepare(`INSERT INTO rental_settlement_entries(id,rentalOrderId,kind,amountCents,occurredOn,note,depositRefundedCents,
    depositRetainedCents,depositAppliedCents,reversesEntryId,operationId,requestData,details,actorId,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, orderId, kind, value, occurredOn, note, refunded, retained, applied, reverses,
      operationId, JSON.stringify(body), details, ctx.actor, ctx.now);
  return id;
}
