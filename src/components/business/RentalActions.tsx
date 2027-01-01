import { useState } from "react";
import type { JournalEntry, RentalCatalog, RentalMachine, RentalOrder } from "@/modules/rentals/read";
import { cents, entryLabels, rentalLabels } from "@/modules/rentals/terms";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { beijingDate, validDate } from "./business-time";
import { CopyValue } from "./CopyValue";
import { IdChoice, RequestState } from "./InventoryRequest";
import { field, OperationReview } from "./OperationReview";
import { orderVersion, paymentPlan, PaymentPlan, rentals, RentalOrderForm, type RentalCallbacks } from "./RentalOrderForm";
import { CorrectionForm, RenewForm } from "./RentalPeriods";
import { Field, Pick } from "./service-actions";
import { money } from "./sale-entry";

const actions = { append: "追加设备", edit: "编辑客户与订单", correct: "更正租期与租金", renew: "登记续租", return: "确认归还",
  return_order: "全部剩余归还", buyout: "租赁转买断", cancel_buyout: "撤销买断", exception: "异常跟进",
  settlement_terms: "编辑收款约定", settlement_payment: "登记收款", settlement_refund: "登记退款", settlement_adjustment: "登记租金调整",
  settlement_deposit: "处理押金", settlement_reverse: "冲正流水" };
export type RentalAction = keyof typeof actions;
export type RentalEdit = { order: RentalOrder; action: RentalAction; machines: RentalMachine[]; entry?: JournalEntry };
export type OpenRental = (action: RentalAction, items?: RentalMachine[], entry?: JournalEntry) => void;

function Returning({ items, warehouse, setWarehouse }: { items: RentalMachine[]; warehouse: string; setWarehouse: (id: string) => void }) {
  const { data, error, retry } = useWorkspaceData<RentalCatalog>(rentals + "?resource=catalog");
  const sites = data?.warehouses || [];
  return <>
    <Field label="实际归还日" value={beijingDate()} kind="date" />
    <Pick label="归还方式" options={["正常归还", "维修归还", "其他"]} />
    {!data ? <RequestState error={error} retry={retry} /> : <label className="desk-wide">实际接收仓库
      <IdChoice label="实际接收仓库" items={sites} value={warehouse} select={setWarehouse} />
      <input type="hidden" name="实际接收仓库" value={sites.find(site => site.id === warehouse)?.name || ""} />
    </label>}
    <p className="desk-wide desk-note">仅确认已经收到的 {items.length} 台设备，按实际归还日重新计算连续在仓天数。</p>
  </>;
}

function Buyout({ item, order }: { item: RentalMachine; order: RentalOrder }) {
  const [price, setPrice] = useState("");
  const [adjustment, setAdjustment] = useState("");
  const [applied, setApplied] = useState("");
  const total = (cents(price) ?? 0) + (cents(adjustment) ?? 0) - (cents(applied) ?? 0);
  return <>
    <Field label="买断方" value={order.customerName} /><Field label="买断来源" value={order.platformName || ""} />
    <Field label="买断日期" kind="date" value={beijingDate()} /><Field label="销售订单号" placeholder="留空自动生成" />
    <label>买断价格（元）<input aria-label="买断价格" name="买断价格" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} /></label>
    <label>买断应收调整（元）<input aria-label="买断应收调整" name="买断应收调整" inputMode="decimal" value={adjustment} placeholder="可填负数" onChange={event => setAdjustment(event.target.value)} /></label>
    <h3 className="desk-wide">本机押金 {money(item.deposit)} · 抵买断款单独核算</h3>
    <Field label="押金退还" kind="money" value={String(item.deposit)} />
    <label>抵买断款（元）<input aria-label="抵买断款" name="抵买断款" inputMode="decimal" placeholder="0.00" value={applied} onChange={event => setApplied(event.target.value)} /></label>
    <Field label="押金留存" kind="money" /><Field label="买断净应收" kind="fixed" key={total} value={money(total/100)} />
    <Field label="结算说明" kind="note" placeholder="留存押金、调整应收或零价买断时必填" />
  </>;
}

function buyoutData(data: FormData, item: RentalMachine) {
  const value = (key: string) => field(data, key);
  const buyerName = value("买断方");
  const buyoutSource = value("买断来源");
  const saleDate = value("买断日期");
  const sellingPrice = value("买断价格");
  const settlementNote = value("结算说明");
  const settlementAdjustment = value("买断应收调整") || "0";
  const depositRefundAmount = value("押金退还") || "0";
  const depositAppliedAmount = value("抵买断款") || "0";
  const depositRetainedAmount = value("押金留存") || "0";
  if (!buyerName || !buyoutSource || !validDate(saleDate) || saleDate < item.rentalStartDate || saleDate > beijingDate()) return "请核对买断方、来源及实际买断日期";
  if ((cents(sellingPrice) ?? -1) < 0 || cents(settlementAdjustment) === null) return "请核对买断价格及应收调整";
  if (!balanced(item.deposit, depositRefundAmount, depositAppliedAmount, depositRetainedAmount)) return "押金须全部分配到退还、抵买断款或留存";
  if ((!Number(sellingPrice) || Number(depositRetainedAmount) || Number(settlementAdjustment)) && !settlementNote) return "请填写结算说明";
  return { buyerName, buyoutSource, saleDate, sellingPrice, saleOrderNo: value("销售订单号"), settlementNote, settlementAdjustment,
    depositRefundAmount, depositAppliedAmount, depositRetainedAmount };
}

function balanced(total: number, ...values: string[]) {
  const amounts = values.map(value => cents(value) ?? -1);
  return amounts.every(value => value >= 0) && amounts.reduce((sum, value) => sum + value, 0) === cents(total);
}

function MachineForm({ order, action, machines, ...props }: RentalEdit & RentalCallbacks) {
  const [warehouse, setWarehouse] = useState("");
  const returning = action === "return" || action === "return_order";
  const item = machines[0];
  function prepare(data: FormData) {
    const base = { ...orderVersion(order), action };
    if (returning) {
      const returnDate = field(data, "实际归还日");
      if (!validDate(returnDate) || returnDate > beijingDate() || machines.some(row => row.rentalStartDate > returnDate)) return "实际归还日须在起租日和今天之间";
      if (!warehouse || !field(data,"实际接收仓库")) return "请手动选择实际接收仓库";
      return { ...base, returnDate, returnType: field(data, "归还方式"), returnWarehouseId: warehouse,
        ...(action === "return_order" ? { expectedRentalRecordIds: machines.map(row => row.id) } : { rentalId: item.id }) };
    }
    if (action === "buyout") {
      const transaction = buyoutData(data, item);
      return typeof transaction === "string" ? transaction : { ...base, rentalId: item.id, ...transaction };
    }
    const undo = action === "cancel_buyout";
    const note = field(data, undo ? "撤销原因" : "跟进说明");
    if (!note) return undo ? "请填写买断撤销原因" : "请填写异常跟进说明";
    return { ...base, rentalId: item.id, ...(undo ? { reason: note } : { note }) };
  }
  return <OperationReview {...props} path={rentals} method="PATCH" title={actions[action]} wide={machines.length > 1 || action === "buyout"}
    prepare={prepare} confirm={returning ? `确认归还 ${machines.length} 台` : undefined} summary={<>
      <div className="svc-brief"><strong><CopyValue label="租赁单号" value={order.rentalNo} /> · {order.customerName}</strong><span>本次 {machines.length} 台</span></div>
      {machines.map(row => <div key={row.id} className="svc-route"><strong>{row.model} · <CopyValue label="SN" value={row.sn} /></strong><span>{rentalLabels[row.status]} · {row.warehouseName}</span></div>)}
      {action === "cancel_buyout" && <p className="desk-note">撤销关联销售 {item.recordNo}，本机恢复在租，原租金流水继续保留。</p>}
    </>}>
    {returning && <Returning items={machines} warehouse={warehouse} setWarehouse={setWarehouse} />}
    {action === "buyout" && <Buyout order={order} item={item} />}
    {action === "cancel_buyout" && <Field label="撤销原因" kind="note" />}
    {action === "exception" && <Field label="跟进说明" kind="note" />}
  </OperationReview>;
}

function SettlementForm({ order, action, entry, ...props }: RentalEdit & RentalCallbacks) {
  const { settlement: current } = order;
  const deposit = action === "settlement_deposit";
  const reverse = action === "settlement_reverse";
  const terms = action === "settlement_terms";
  const payment = action === "settlement_payment";
  const refund = action === "settlement_refund";
  const label = payment ? "实收租金" : refund ? "退还租金" : "调整金额";
  const [amountText, setAmountText] = useState("");
  const balance = payment ? current.outstandingAmount : current.refundDueAmount;
  const entered = cents(amountText);
  const remaining = Math.round(balance * 100) - (entered ?? 0);
  function prepare(data: FormData) {
    const occurredOn = field(data, "发生日期");
    const note = field(data, reverse ? "冲正原因" : "说明");
    const base = { ...orderVersion(order), action, occurredOn, note };
    if (!validDate(occurredOn) || occurredOn > beijingDate()) return "请核对发生日期，不能晚于今天";
    if (terms) {
      const plan = paymentPlan(data);
      return typeof plan === "string" ? plan : { ...base, ...plan };
    }
    if (reverse) return note ? { ...base, entryId: entry?.id, reason: note } : "请填写冲正原因";
    if (deposit) {
      const refundedAmount = field(data, "押金退还") || "0";
      const appliedToRentAmount = field(data, "抵扣租金") || "0";
      const retainedAmount = field(data, "押金留存") || "0";
      if (!balanced(current.unhandledDepositAmount, refundedAmount, appliedToRentAmount, retainedAmount)) return "押金退还、抵租和留存合计须等于剩余押金";
      if (Number(appliedToRentAmount) > current.outstandingAmount || Number(retainedAmount) && !note) return "抵租金额不能超过待收租金，留存押金请填写说明";
      return { ...base, refundedAmount, appliedToRentAmount, retainedAmount };
    }
    const amount = field(data, label);
    if (!cents(amount) || (payment || refund) && Number(amount) < 0) return "请输入有效的非零金额，最多两位小数";
    if (payment && Number(amount) > current.outstandingAmount || refund && Number(amount) > current.refundDueAmount) return "金额超过当前可处理余额";
    if (!payment && !note) return "退款和调整请说明原因";
    return { ...base, amount };
  }
  return <OperationReview {...props} path={rentals} method="PATCH" title={actions[action]} prepare={prepare} focusFirstField={payment || refund} summary={<>
    <div className="svc-brief"><strong>{order.rentalNo} · {order.customerName}</strong><span>整单 {order.totalCount} 台</span></div>
    <div className="svc-route"><span>应收 {money(current.dueAmount)}</span><span>净实收 {current.paymentPlan ? money(current.paidAmount) : "待核对"}</span>
      <strong>{!current.paymentPlan ? "待核对" : current.refundDueAmount ? `待退 ${money(current.refundDueAmount)}` : `待收 ${money(current.outstandingAmount)}`}</strong></div>
    {(payment || refund) && <p className="rent-balance" role="status">
      {entered !== null && entered > 0 && (remaining < 0 ? "金额超过当前余额" : `本次${payment ? "收款后待收" : "退款后待退"} ${money(remaining / 100)}`)}
    </p>}
    {deposit && <p className="desk-note">剩余押金 {money(current.unhandledDepositAmount)}，请一次分配完毕。</p>}
    {entry && <p className="desk-note">冲正原流水　{entry.occurredOn} · {entryLabels[entry.kind]} {money(entry.amount)} · {entry.actorName} {entry.note}</p>}
  </>}>
    {terms && <PaymentPlan order={order} />}
    {(payment || refund) && <div className="rent-amount">
      <label>{label}（元）<input name={label} aria-label={label} inputMode="decimal" placeholder="0.00"
        value={amountText} onChange={event => setAmountText(event.target.value)} /></label>
      <button type="button" onClick={() => setAmountText(balance.toFixed(2))}>{payment ? "全额收款" : "全额退款"}</button>
    </div>}
    <Field label="发生日期" value={beijingDate()} kind="date" />
    {deposit && <><Field label="押金退还" value={String(current.unhandledDepositAmount)} kind="money" />
      <Field label="抵扣租金" kind="money" /><Field label="押金留存" kind="money" /></>}
    {action === "settlement_adjustment" && <Field label={label} kind="money" placeholder="减免填负数" />}
    <Field label={reverse ? "冲正原因" : "说明"} kind="note" />
  </OperationReview>;
}

export function RentalActionForm(props: RentalEdit & RentalCallbacks) {
  if (props.action === "edit" || props.action === "append") return <RentalOrderForm {...props} edit={props.action === "edit"} />;
  if (props.action === "renew") return <RenewForm {...props} />;
  if (props.action === "correct") return <CorrectionForm {...props} />;
  if (props.action.startsWith("settlement_")) return <SettlementForm {...props} />;
  return <MachineForm {...props} />;
}
