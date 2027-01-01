import { CircleCheck, CircleDashed, CircleHelp, CircleMinus, Clock3, Undo2 } from "lucide-react";
import type { RentalList } from "@/modules/rentals/read";
import { collectionLabels, dueLabels, paymentLabels, rentLabels } from "@/modules/rentals/terms";
import { IntentLink } from "../original-home/IntentLink";
import { CopyValue } from "./CopyValue";
import { money } from "./sale-entry";
import type { useDesk } from "./service-actions";
import "./rental-collections.css";

type Row = RentalList["items"][number];
type OverviewProps = {
  data?: RentalList; value: string; change: (value: string) => void; expanded: boolean; toggle: () => void;
};
const collectionKeys = Object.keys(collectionLabels) as (keyof typeof collectionLabels)[];
const statusIcons = { unpaid: CircleDashed, partially_paid: CircleMinus, paid: CircleCheck, refund_due: Undo2, unknown: CircleHelp };

export function CollectionOverview({ data, value, change, expanded, toggle }: OverviewProps) {
  const stats = data?.collections;
  const confirmed = data && data.total > data.collections.unconfirmed;
  const amount = (value?: number) => confirmed && value !== undefined ? money(value) : "—";
  return <section className="rent-overview" aria-label="租金收款汇总">
    <div className="rent-controls">
      <div role="group" aria-label="按收款状态筛选" className="rent-filters">
        {collectionKeys.map(key => <button type="button" key={key} aria-pressed={key === value} onClick={() => change(key)}>
          {key === "overdue" && <Clock3 size={14} aria-hidden />}{collectionLabels[key]}
          <span>{stats?.counts[key] ?? "–"}</span>
        </button>)}
      </div>
      <label className="rent-toggle"><input type="checkbox" className="desk-check" checked={expanded} onChange={toggle} />展开收付明细</label>
    </div>
    <dl className="rent-totals" aria-label="匹配订单合计">
      <div><dt>待收租金</dt><dd>{amount(stats?.outstanding)}</dd></div>
      <div data-alert={!!stats?.overdue}><dt>其中已逾期</dt><dd>{amount(stats?.overdue)}</dd></div>
      <div><dt>应收租金</dt><dd>{amount(stats?.due)}</dd></div>
      <div><dt title="已收租金减退款，加上押金抵租">净实收</dt><dd>{amount(stats?.paid)}</dd></div>
      <div><dt>待退租金</dt><dd>{amount(stats?.refund)}</dd></div>
    </dl>
    {!!stats?.unconfirmed && <p className="rent-unconfirmed">{stats.unconfirmed} 单待核对，暂未计入合计。</p>}
  </section>;
}

function progress(row: Row) {
  if (row.activeCount) return row.activeCount === row.totalCount ? `在租 ${row.totalCount} 台` : `在租 ${row.activeCount} / ${row.totalCount} 台`;
  if (!row.boughtOutCount) return `已归还 ${row.totalCount} 台`;
  if (!row.returnedCount) return `已买断 ${row.totalCount} 台`;
  return `归还 ${row.returnedCount} 台 · 买断 ${row.boughtOutCount} 台`;
}

function CollectionState({ row }: { row: Row }) {
  const { rentStatus, paymentPlan, collectionDate, collectionOverdue } = row.settlement;
  const Icon = statusIcons[rentStatus];
  return <div className="rent-state">
    <div><strong data-status={rentStatus}><Icon size={16} aria-hidden />{rentLabels[rentStatus]}</strong>
      {collectionOverdue && <span className="rent-overdue">收款逾期</span>}
    </div>
    <small>{paymentPlan ? paymentLabels[paymentPlan] : row.orderId ? "待登记收款约定" : "历史订单待补全"}
      {collectionDate && ` · 约收 ${collectionDate}`}</small>
  </div>;
}

function RentAmounts({ row }: { row: Row }) {
  const account = row.settlement;
  const refund = account.refundDueAmount > 0;
  const owing = account.paymentPlan && account.outstandingAmount > 0;
  return <dl className="rent-amounts">
    <div><dt>应收租金</dt><dd>{money(account.dueAmount)}</dd></div>
    <div><dt>净实收</dt><dd>{account.paymentPlan ? money(account.paidAmount) : "—"}</dd></div>
    <div data-balance={account.collectionOverdue ? "late" : refund ? "refund" : owing ? "owing" : "clear"}>
      <dt>{refund ? "待退租金" : "待收租金"}</dt>
      <dd>{account.paymentPlan ? money(account.refundDueAmount || account.outstandingAmount) : "—"}</dd>
    </div>
  </dl>;
}

function LeaseInfo({ row }: { row: Row }) {
  const { machine, settlement } = row;
  const end = row.nearestDueDate || row.agreedDueTo;
  return <div className="rent-info">
    <span>{progress(row)} · {machine.model}{row.totalCount > 1 ? " 等" : <> · <CopyValue label="SN" value={machine.sn} /></>}
      {row.matchedCount < row.totalCount && `（匹配 ${row.matchedCount} 台）`}</span>
    <span>{row.startDate} 起 · {row.activeCount ? `${end} ${row.activeCount > 1 ? "最近到期" : "到期"}` : `${row.actualEndDate || end} ${row.actualEndDate ? "结束" : "约定到期"}`}
      {row.due !== "normal" && <b>设备{dueLabels[row.due]}</b>}</span>
    <span>{settlement.unhandledDepositAmount > 0 ? `剩余押金 ${money(settlement.unhandledDepositAmount)}` : settlement.depositAmount ? "押金已处理" : "无押金"}</span>
    {settlement.lastPaymentDate && !row.payments && <span>最近收款 {settlement.lastPaymentDate} · 共 {settlement.paymentCount} 笔</span>}
    {settlement.rentCreditAmount > 0 && <span>押金抵租 {money(settlement.rentCreditAmount)}</span>}
    {settlement.status === "completed" && <span>订单完结</span>}
  </div>;
}

function PaymentLines({ row }: { row: Row }) {
  if (!row.payments || !row.settlement.paymentPlan) return null;
  return <section className="rent-lines" aria-label={`${row.rentalNo} 有效收付明细`}>
    {!row.payments.length && <span>暂无有效收付款记录</span>}
    {row.payments.map(entry => <div key={entry.id}>
      <time>{entry.occurredOn}</time>
      <span>{entry.kind === "deposit" ? "押金抵租" : entry.kind === "refund" ? "退款" : "收款"}</span>
      <strong>{entry.kind === "refund" ? "−" : "+"}{money(entry.amount)}</strong>
      <span>{entry.actorName}</span>
      {entry.note && <span>{entry.note}</span>}
    </div>)}
  </section>;
}

export function RentalStatement({ row, desk }: { row: Row; desk: ReturnType<typeof useDesk> }) {
  const { settlement, orderKey } = row;
  const href = (panel: string) => desk.href(orderKey, { panel, rentalId: "" });
  const payment = settlement.rentStatus === "unpaid" || settlement.rentStatus === "partially_paid";
  const refund = settlement.rentStatus === "refund_due";
  const check = settlement.rentStatus === "unknown";
  const deposit = settlement.status === "ended" && settlement.unhandledDepositAmount > 0;
  return <article className="rent-statement" aria-label={`${row.customerName} ${row.rentalNo}`} data-selected={desk.selected === orderKey}>
    <div className="rent-customer">
      <div><IntentLink href={href("devices")}>{row.customerName}</IntentLink>
        <CopyValue label="客户电话" value={row.customerPhone} /></div>
      <small><CopyValue label="租赁单号" value={row.rentalNo} /></small>
    </div>
    <CollectionState row={row} />
    <RentAmounts row={row} />
    <LeaseInfo row={row} />
    <div className="rent-actions">
      {(payment || refund) && <IntentLink className="rent-register" href={href(payment ? "payment" : "refund")}>
        {payment ? "登记收款" : "登记退款"}
      </IntentLink>}
      <IntentLink href={href("settlement")}>{check ? "核对收款" : !payment && !refund && deposit ? "处理押金" : "结算明细"}</IntentLink>
      <IntentLink href={href("devices")}>设备办理</IntentLink>
    </div>
    <PaymentLines row={row} />
  </article>;
}
