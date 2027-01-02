import { useId, useState } from "react";
import { productName } from "@/lib/product";
import type { JournalEntry, RentalOrder } from "@/modules/rentals/read";
import { billingLabels, dueLabels, entryLabels, paymentLabels, rentalLabels, rentLabels } from "@/modules/rentals/terms";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { RequestState } from "./InventoryRequest";
import { RentalActionForm, type OpenRental, type RentalEdit } from "./RentalActions";
import { rentals, type RentalCallbacks } from "./RentalOrderForm";
import { money } from "./sale-entry";
import { ActionDialog } from "./WorkControls";
import { CopyValue } from "./CopyValue";

const events: Record<string,string> = { created: "租赁出库", renewed: "续租", returned: "设备归还", buyout: "租赁买断",
  buyout_reversed: "买断撤销", terms_corrected: "租期更正", order_info_changed: "客户资料更正", item_added: "追加设备",
  exception_followup: "异常跟进", order_info_edited: "租单资料更正", terms_edited: "原条款更正" };

function Customer({ order, open }: { order: RentalOrder; open: OpenRental }) {
  return <>
    <dl className="svc-summary">
      <div><dt>客户</dt><dd>{order.customerName} · <CopyValue label="客户电话" value={order.customerPhone} fallback="未填写" /></dd></div><div><dt>联系地址</dt><dd>{order.customerAddress}</dd></div>
      <div><dt>经手账号 / 业务员</dt><dd>{order.handlerName || "待补充"} · {order.salespersonName || "待补充"}</dd></div>
      <div><dt>来源</dt><dd>{order.sourceType === "online" ? <>线上 · {order.platformName} · <CopyValue label="平台单号" value={order.platformOrderNo} fallback="未填写" /></> : order.sourceType === "offline" ? "线下" : "待核对"}</dd></div>
      <div><dt>起租 / 约定到期</dt><dd>{order.startDate} 至 {order.agreedDueTo}</dd></div>
      <div><dt>租赁结束 / 订单完结</dt><dd>{order.actualEndDate || "—"} · {order.settlement.completedAt || "—"}</dd></div>
      <div><dt>订单备注</dt><dd>{order.remark || "—"}</dd></div>
    </dl>
    <button type="button" className="desk-secondary" onClick={() => open("edit")}>编辑客户与订单</button>
  </>;
}

function entryInfo(row: JournalEntry, order: RentalOrder) {
  if (row.kind === "deposit") return `退还 ${money(row.refundedAmount)} · 留存 ${money(row.retainedAmount)} · 抵租 ${money(row.appliedToRentAmount)}`;
  if (row.kind === "terms") return row.terms || "收款约定已修改";
  if (row.kind === "reversal") {
    const prior = order.entries.find(item => item.id === row.reversesEntryId);
    return prior ? `${prior.occurredOn} · ${entryLabels[prior.kind]} ${money(prior.amount)}` : "原流水待核对";
  }
  return money(row.amount);
}

function Settlement({ order, open }: { order: RentalOrder; open: OpenRental }) {
  const account = order.settlement;
  const plan = account.paymentPlan;
  if (!order.orderId) return <div className="svc-line"><span>历史租赁记录，补全订单资料后可登记收款约定。</span>
    <button className="desk-secondary" onClick={() => open("edit")}>补全订单资料</button></div>;
  return <>
    <div className="svc-line"><strong>{rentLabels[account.rentStatus]}</strong>
      <span>{plan ? paymentLabels[plan] : "请先登记收款约定"}{account.collectionDate && ` · 约定 ${account.collectionDate}`}</span>
      {account.collectionOverdue && <span className="svc-blocked">收款逾期</span>}
      <button className="svc-link" type="button" onClick={() => open("settlement_terms")}>{plan ? "编辑收款约定" : "登记收款约定"}</button>
    </div>
    <dl className="svc-summary">
      <div><dt>约定租金 / 调整</dt><dd>{money(account.agreedAmount)} / {money(account.adjustedAmount)}</dd></div>
      <div><dt>应收租金</dt><dd>{money(account.dueAmount)}</dd></div><div><dt>净实收</dt><dd>{plan ? money(account.paidAmount) : "待核对"}</dd></div>
      <div><dt>{account.refundDueAmount ? "待退款" : "待收款"}</dt><dd>{plan ? money(account.refundDueAmount || account.outstandingAmount) : "待核对"}</dd></div>
      <div><dt>押金合计</dt><dd>{money(account.depositAmount)}</dd></div>
      <div><dt>剩余待处理押金</dt><dd>{money(account.unhandledDepositAmount)}</dd></div>
      {account.completedAt && <div><dt>订单完结时间</dt><dd>{account.completedAt}</dd></div>}
    </dl>
    {plan && <div className="desk-actions svc-buttons">
      {account.outstandingAmount > 0 && <button className="button button-primary work-action" onClick={() => open("settlement_payment")}>登记收款</button>}
      {account.refundDueAmount > 0 && <button className="button button-primary work-action" onClick={() => open("settlement_refund")}>登记退款</button>}
      {account.unhandledDepositAmount > 0 && account.status === "ended" && <button className="desk-secondary" onClick={() => open("settlement_deposit")}>处理押金</button>}
      <button className="desk-secondary" onClick={() => open("settlement_adjustment")}>租金调整</button>
    </div>}
    <h3 className="svc-subhead">结算流水</h3>
    {!order.entries.length && <p className="desk-note">暂无收付款记录</p>}
    {order.entries.map(row => <div key={row.id} className="svc-line rental-journal" data-reversed={!!row.reversedAt}>
      <span>{row.occurredOn} · {row.actorName}</span>
      <span><strong>{entryLabels[row.kind]}　{entryInfo(row, order)}</strong>{row.note && <small>{row.note}</small>}</span>
      {row.reversedAt ? <span>已冲正</span> : row.kind !== "reversal" && row.kind !== "terms" &&
        <button type="button" className="svc-link" onClick={() => open("settlement_reverse", [], row)}>冲正</button>}
    </div>)}
  </>;
}

type MachineProps = { order: RentalOrder; single: boolean; open: OpenRental; inspect: (id: string) => void;
  selected: string[]; setSelected: (ids: string[]) => void };
function Machines({ order, single, open, inspect, selected, setSelected }: MachineProps) {
  const prefix = useId();
  const active = order.machines.filter(row => row.status === "renting");
  const picked = single ? order.machines : order.machines.filter(row => selected.includes(row.id));
  const renting = picked.length > 0 && picked.every(row => row.status === "renting" && row.linked);
  const one = picked.length === 1;
  const limit = picked.length > 50;
  return <>
    {!single && <div className="svc-line">
      <strong>已选 {picked.length} 台</strong>
      {active.length > 0 && <button type="button" className="svc-link" onClick={() => setSelected(active.map(row => row.id))}>全选在租</button>}
      {picked.length > 0 && <button className="svc-link" onClick={() => setSelected([])}>清空</button>}
      {order.orderId && !!active.length && <>
        <button className="svc-link" onClick={() => open("return_order", active)}>全部剩余归还 · {active.length} 台</button>
        <button className="svc-link" onClick={() => open("append")}>追加设备</button>
      </>}
    </div>}
    {order.machines.map(item => <div className="svc-machine" key={item.id}>
      <div className="svc-machine-name">
        {!single && <input id={`${prefix}-${item.id}`} type="checkbox" className="desk-check" checked={selected.includes(item.id)}
          aria-label={`选择 ${item.sn}`} onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />}
        <span><label htmlFor={single ? undefined : `${prefix}-${item.id}`}>{productName(item)}</label>
          <small><CopyValue label="SN" value={item.sn} /> · {item.warehouseName}</small></span>
      </div>
      <span>{item.rentalStartDate} 至 {item.rentalEndDate}<small>租金 {money(item.amount)} · 押金 {money(item.deposit)}</small></span>
      <span>{rentalLabels[item.status]}<small>{item.returnDate || dueLabels[item.due]}{item.status === "renting" && !item.linked && " · 库存待核实"}</small></span>
      {!single && <button type="button" className="svc-link" onClick={() => inspect(item.id)}>逐机履历</button>}
    </div>)}
    <div className="desk-actions svc-buttons">
      {active.length > 0 && <>
        <button className="button button-primary work-action" disabled={!renting || limit} onClick={() => open("renew", picked)}>登记续租</button>
        <button className="desk-secondary" disabled={!renting || !one} onClick={() => open("return", picked)}>确认归还{renting && one && " · 1 台"}</button>
        <button className="desk-secondary" disabled={!renting || !one} onClick={() => open("buyout", picked)}>租赁转买断</button>
        <button className="desk-secondary" disabled={!renting || !one} onClick={() => open("exception", picked)}>异常跟进</button>
      </>}
      {one && picked[0].status === "purchased" && <button className="desk-secondary" onClick={() => open("cancel_buyout", picked)}>撤销买断</button>}
      <button className="desk-secondary" disabled={!picked.length || picked.some(row => !row.periods.length)} onClick={() => open("correct", picked)}>更正租期与租金</button>
    </div>
    {!picked.length && <p className="desk-note">勾选本次办理的设备，或打开逐机履历单独办理。</p>}
    {picked.length > 1 && <p className="desk-note">续租一次最多 50 台。部分归还请逐台办理。</p>}
  </>;
}

function historyNote(row: RentalOrder["events"][number]) {
  if (row.eventType !== "terms_corrected") return row.note;
  const describe = (value: unknown) => {
    if (!value || typeof value !== "object" || !("startDate" in value && "endDate" in value && "totalAmount" in value)) return "";
    return `${value.startDate} 至 ${value.endDate} · ${money(Number(value.totalAmount))}`;
  };
  const before = describe(row.beforeData);
  const after = describe(row.afterData);
  return before && after ? `${row.note}　${before} → ${after}` : row.note;
}

function History({ order }: { order: RentalOrder }) {
  const { state } = useWorkPages();
  const { canOpen } = useSession();
  const item = order.machines[0];
  return <>
    <div className="svc-line"><span>{item.config}</span>{canOpen("inventory") && <IntentLink className="svc-link" href={detailAddress(state.pages, "inventory", item.inventoryId)}>库存履历</IntentLink>}</div>
    {item.salesRecordId && <div className="svc-line">
      <span>{item.buyoutBuyerName} · {item.buyoutSource} · 买断 {money(item.sellingPrice || 0)}</span>
      <IntentLink className="svc-link" href={entryHref("records", { recordId: item.salesRecordId })}>{item.recordNo || "买断销售单"}</IntentLink>
      <p className="desk-note">押金退还 {money(item.depositRefundAmount || 0)} · 抵买断款 {money(item.depositAppliedAmount || 0)} · 留存 {money(item.depositRetainedAmount || 0)} · 应收调整 {money(item.settlementAdjustment || 0)} {item.settlementNote}</p>
    </div>}
    <h3 className="trade-scope">逐期租金</h3>
    {item.periods.map((period, index) => <div className="trade-line" key={period.renewalId || "initial"}>
      <span>{index ? `续租 ${index}` : "首期"} · {period.startDate} 至 {period.endDate}<small>{billingLabels[period.billingUnit]}
        {period.duration > 0 && ` · ${period.duration} × ${money(period.unitPrice)}`} {period.note}</small></span>
      <span>{money(period.totalAmount)}{!!period.depositDelta && <small>押金增减 {money(period.depositDelta)} · {period.depositChangeReason}</small>}</span>
    </div>)}
    <h3 className="trade-scope">办理记录</h3>
    {order.events.map(row => <div key={row.id} className="trade-line"><span>{events[row.eventType] || "租赁记录"}<small>{historyNote(row)}</small></span>
      <span>{row.actor}<small>{row.createdAt}</small></span></div>)}
    {!order.events.length && <p className="desk-note">暂无经办记录</p>}
  </>;
}

const panels = { devices: "租赁设备", settlement: "收款与结算", customer: "客户与经办" };
type Props = RentalCallbacks & { orderKey: string; rentalId: string; billing: boolean; quick?: "payment" | "refund"; message: string;
  inspect: (id: string, orderKey: string) => void; refreshList: () => void };
export function RentalDetail({ orderKey, rentalId, billing, quick, message, inspect, saved, close, refreshList }: Props) {
  const single = !!rentalId;
  const [panel, select] = useState(billing ? "settlement" : "devices");
  const [active, setActive] = useState<RentalEdit>();
  const [selected, setSelected] = useState<string[]>([]);
  const params = new URLSearchParams(single ? { resource: "machine-detail", id: rentalId } : { resource: "order-detail", orderKey });
  const { data, error, retry } = useWorkspaceData<RentalOrder>(active ? null : `${rentals}?${params}`);
  usePageChanges(!!active);
  if (active && quick) return <RentalActionForm {...active} close={close} saved={saved} />;
  if (active) return <RentalActionForm {...active} close={() => setActive(undefined)} saved={receipt => {
    setActive(undefined);
    setSelected([]);
    saved(receipt);
  }} />;
  const quickTitle = quick === "payment" ? "登记收款" : "登记退款";
  if (!data) return <ActionDialog title={quick ? quickTitle : "租赁详情"} wide={!quick} loading={!error} onClose={close}>
    {message && <p role="status" className="svc-result">{message}</p>}<RequestState error={error} retry={retry} />
  </ActionDialog>;
  if (quick) {
    const account = data.settlement;
    const balance = quick === "payment" ? account.outstandingAmount : account.refundDueAmount;
    if (data.orderId && account.paymentPlan && balance > 0) {
      // Freeze the re-read order and its revision for the entire edit and review flow.
      setActive({ order: data, action: quick === "payment" ? "settlement_payment" : "settlement_refund", machines: [] });
      return null;
    }
    return <ActionDialog title={quickTitle} onClose={() => { refreshList(); close(); }}>
      <p role="status">{data.rentalNo} · {rentLabels[account.rentStatus]}，请重新核对订单余额。</p>
    </ActionDialog>;
  }
  const open: OpenRental = (action, machines = [], entry) => setActive({ order: data, action, machines, entry });
  const item = data.machines[0];
  const status = data.settlement.status === "completed" ? "订单完结" : data.activeCount ? `在租 ${data.activeCount} 台` : "租赁已结束";
  const machines = <Machines order={data} single={single} open={open} selected={selected} setSelected={setSelected}
    inspect={id => inspect(id, data.orderKey)} />;
  return <ActionDialog wide title={`${data.rentalNo} · ${data.customerName}`} copyNumber={data.rentalNo} onClose={close}>
    {message && <p role="status" className="svc-result">{message}</p>}
    {single ? <div className="svc-brief"><strong>单机履历 · {item.sn}</strong><button className="svc-link" onClick={() => inspect("",data.orderKey)}>查看整单 · {data.totalCount} 台</button></div>
      : <>
        <div className="svc-brief"><span>整单 {data.totalCount} 台 · {data.rentalType && billingLabels[data.rentalType]} · {money(data.settlement.dueAmount)}</span><strong>{status}</strong></div>
        <div className="work-tabs svc-steps" role="group" aria-label="订单详情">
          {Object.entries(panels).map(([key,label]) => <button key={key} type="button" aria-pressed={panel === key} onClick={() => select(key)}>{label}</button>)}
        </div>
      </>}
    {single && <>{machines}<History order={data} /></>}
    {!single && <>
      <div hidden={panel !== "devices"}>{machines}</div>
      {panel === "settlement" && <Settlement order={data} open={open} />}
      {panel === "customer" && <Customer order={data} open={open} />}
    </>}
  </ActionDialog>;
}
