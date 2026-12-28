import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict, date, inputText, invalid, object, text, type Data } from "@/lib/trade";
import type { RentalMachine, RentalOrder } from "./read";
import { amount, audit, list, machine, required, safeAmount, syncDates, type Context } from "./support";
import { billing, duration, shift, type Period } from "./terms";

function extension(item: RentalMachine, body: Data) {
  const previous = item.rentalEndDate;
  if (previous !== body.expectedPreviousEndDate) conflict(`${item.sn} 到期日已变化，请重新核对`);
  const start = shift(previous, 1);
  const end = date(text(body.newEndDate), "续租到期日");
  const unit = billing(body.billingUnit ?? item.rentalType);
  const mode = text(body.priceMode);
  if (!unit || !["original_unit", "custom_unit", "custom_total"].includes(mode)) invalid("请核对续租的计费与定价方式");
  if (unit === "fixed" && mode !== "custom_total" || item.rentalType === "fixed" && mode === "original_unit") {
    invalid("固定总额租期需要填写本次租金");
  }
  const units = duration(previous, end, unit);
  if (!start || end < start || (unit !== "fixed" && !units)) invalid(`${item.sn} 的到期日应延后至少一个完整计费单位`);
  const byTotal = mode === "custom_total";
  const rate = amount(byTotal ? body.totalAmount : mode === "original_unit" ? item.rentalUnitPrice : body.unitPrice, "本次租金");
  const total = safeAmount(byTotal ? rate : rate * units);
  const unitPrice = unit === "fixed" ? 0 : safeAmount(byTotal ? Math.round(rate / units) : rate);
  const delta = amount(body.depositDelta ?? 0, "押金增减", true);
  const deposit = safeAmount(amount(item.deposit, "原押金") + delta);
  const reason = inputText(body.depositChangeReason, "押金调整原因", 500);
  const note = inputText(body.note, "续租备注");
  if (deposit < 0) invalid(`${item.sn} 的押金不能退至负数`);
  if (delta && !reason) invalid(`请填写 ${item.sn} 的押金调整原因`);
  if (!total && !note) invalid(`请填写 ${item.sn} 零租金续租的原因`);
  return { id: randomUUID(), item, previous, start, end, unit, mode, units, unitPrice, total, delta: delta / 100, deposit, reason, note };
}

export function renew(ctx: Context, order: RentalOrder, body: Data) {
  const inputs = body.action === "renew" ? [body] : list(body.items, 50, "续租设备");
  const plans = inputs.map(input => extension(machine(order, input.rentalId || input.id), input));
  if (new Set(plans.map(row => row.item.id)).size !== plans.length) invalid("请移除重复的续租设备");
  const batchId = randomUUID();
  const insert = db.prepare(`INSERT INTO rental_renewals(id,batchId,rentalRecordId,rentalOrderId,periodStartDate,previousEndDate,
    newEndDate,billingUnit,duration,priceMode,unitPrice,totalAmount,depositBefore,depositDelta,depositAfter,depositChangeReason,note,actorId,createdAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const update = db.prepare(`UPDATE rental_records SET rentalEndDate=?,deposit=?,updatedAt=? WHERE id=? AND rentalEndDate=?
    AND deposit=? AND status='renting' AND deleted=0`);
  for (const row of plans) {
    const { item, id, previous, start, end, unit, mode, units, unitPrice, total, deposit, delta, reason, note } = row;
    if (update.run(end, deposit, ctx.now, item.id, previous, item.deposit).changes !== 1) conflict(`${item.sn} 的租赁记录已变化`);
    insert.run(id, batchId, item.id, order.orderId, start, previous, end, unit, units, mode, unitPrice, total,
      item.deposit, delta, deposit, reason, note, ctx.actor, ctx.now);
    audit(ctx, order.orderId, item.id, "renewed", note || `续租至 ${end}`, { endDate: previous, deposit: item.deposit },
      { renewalId: id, endDate: end, totalAmount: total, deposit, depositChangeReason: reason });
  }
  syncDates(ctx, order.orderId);
  return plans.map(row => row.item.id);
}

function correction(period: Period, input: Data): Period {
  const { expected, changes } = input;
  const snapshot = ["startDate", "endDate", "unitPrice", "totalAmount", "billingUnit", "duration", "priceMode"] as const;
  if (!object(expected) || snapshot.some(key => (expected[key] ?? null) !== period[key])) conflict("原租期或计价已变化，请核对最新条款");
  if (!object(changes)) invalid("请填写更正内容");
  const startDate = date(text(changes.startDate ?? period.startDate), "租期开始日期");
  const endDate = date(text(changes.endDate ?? period.endDate), "租期结束日期");
  const unit = period.billingUnit;
  const boundary = period.renewalId ? shift(startDate, -1) : startDate;
  const units = duration(boundary, endDate, unit);
  if (endDate <= boundary || unit !== "fixed" && !units) invalid("更正后的租期须包含一个完整计费单位");
  const byTotal = unit === "fixed" || period.priceMode === "custom_total";
  const price = byTotal ? "totalAmount" : "unitPrice";
  if (Object.keys(changes).some(key => ![price, "startDate", "endDate"].includes(key))) invalid("请按原定价方式修改租金");
  const rate = amount(changes[price] ?? period[price], "更正租金");
  if (!period.renewalId && !rate) invalid("首期租金须大于零");
  if (startDate === period.startDate && endDate === period.endDate && rate / 100 === period[price]) return period;
  const unitPrice = unit === "fixed" ? 0 : safeAmount(byTotal ? Math.round(rate / units) : rate);
  const priceMode = period.priceMode === "original_unit" && unitPrice !== period.unitPrice ? "custom_unit" : period.priceMode;
  return { ...period, startDate, endDate, duration: units, priceMode, unitPrice, totalAmount: safeAmount(byTotal ? rate : rate * units) };
}

function amend(item: RentalMachine, edits: Map<string, Data>) {
  const periods = item.periods.map(period => {
    const input = edits.get(period.renewalId || "");
    if (!input) return period;
    edits.delete(period.renewalId || "");
    return correction(period, input);
  });
  if (edits.size || !periods.length) conflict("该租期已不属于原订单");
  if (item.returnDate && periods[0].startDate > item.returnDate) invalid(`${item.sn} 的起租日不能晚于实际归还或买断日期`);
  let delta = 0;
  let priceChanged = false;
  const changes = [];
  for (const [index, after] of periods.entries()) {
    if (index && after.startDate !== shift(periods[index - 1].endDate, 1)) invalid(`${item.sn} 的相邻租期须连续，请一并更正边界`);
    const before = item.periods[index];
    if (after === before) continue;
    delta += amount(after.totalAmount, "新租金") - amount(before.totalAmount, "原租金");
    priceChanged ||= after.unitPrice !== before.unitPrice || after.totalAmount !== before.totalAmount;
    changes.push({ before, after });
  }
  return { item, periods, changes, delta, priceChanged };
}

export function correctPeriods(ctx: Context, order: RentalOrder, body: Data) {
  const reason = required(body.reason, "更正原因", 500);
  const grouped = new Map<string, Map<string, Data>>();
  for (const input of list(body.items, 100, "待更正租期")) {
    const id = text(input.rentalId);
    const edits = grouped.get(id) || new Map<string, Data>();
    const renewal = text(input.renewalId);
    if (edits.has(renewal)) invalid("更正清单包含重复的期次");
    edits.set(renewal, input);
    grouped.set(id, edits);
  }
  const plans = [...grouped].map(([id, edits]) => amend(machine(order, id, false), edits)).filter(row => row.changes.length);
  if (!plans.length) invalid("租赁条款没有变化");
  const { settlement } = order;
  if (plans.some(plan => plan.priceChanged) && (settlement.status === "completed" || settlement.rentStatus === "paid" && settlement.paidAmount > 0)) {
    conflict("租金已结清，请通过租金调整登记金额变化");
  }
  const adjusted = plans.reduce((total, row) => total + row.delta, amount(settlement.dueAmount, "应收租金"));
  if (adjusted < 0 || !Number.isSafeInteger(adjusted)) invalid("更正后应收金额无效，请先核对原有租金调整");
  for (const { item, periods, changes } of plans) {
    const first = periods[0];
    db.prepare(`UPDATE rental_records SET rentalStartDate=?,rentalEndDate=?,rentalDuration=?,rentalUnitPrice=?,rentalTotalPrice=?,updatedAt=?
      WHERE id=?`).run(first.startDate, periods.at(-1)!.endDate, first.duration, first.unitPrice, first.totalAmount, ctx.now, item.id);
    for (const { before, after } of changes) {
      if (after.renewalId) {
        db.prepare(`UPDATE rental_renewals SET periodStartDate=?,previousEndDate=?,newEndDate=?,duration=?,priceMode=?,unitPrice=?,totalAmount=?
          WHERE id=? AND rentalRecordId=?`).run(after.startDate, shift(after.startDate, -1), after.endDate, after.duration, after.priceMode,
            after.unitPrice, after.totalAmount, after.renewalId, item.id);
      }
      audit(ctx, order.orderId, item.id, "terms_corrected", reason, before, after);
    }
  }
  syncDates(ctx, order.orderId);
  return plans.map(row => row.item.id);
}
