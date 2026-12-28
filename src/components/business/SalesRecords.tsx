import { ChevronRight, Download, Plus, RotateCcw } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useWorkPages } from "../original-home/WorkPages";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { warehouseOptions } from "../original-home/inventory-totals";
import { DateField } from "./DateField";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { channels } from "./directory-data";
import { beijingDate, validDate } from "./business-time";
import { canCancelSale, money, saleTotals, type SaleOrder } from "./sale-data";
import { TradeEmpty } from "./trade-controls";
import { cancelSale, useSaleOrders } from "./use-sale-preview";

function SaleDetail({ order, close, back }: { order: SaleOrder; close: () => void; back?: () => void }) {
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const [failed, setFailed] = useState(false);
  const totals = saleTotals(order.items);
  const cancelled = order.status === "已撤销";
  const linked = order.items.some(item => item.service);
  const reversible = canCancelSale(order);
  function confirmCancel() {
    if (!review) return setReview(true);
    if (!cancelSale(order.number, reason)) return setFailed(true);
    setCancel(false);
  }
  if (cancel && reversible) return <ActionDialog title={review ? "核对销售撤销" : "撤销销售"} onClose={() => { setCancel(false); setReview(false); }} footer={<>
    <button className="desk-secondary" onClick={() => review ? setReview(false) : setCancel(false)}>{review ? "继续编辑" : "返回详情"}</button>
    <button disabled={!reason.trim()} className="button button-primary work-action" onClick={confirmCancel}>{review ? "确认撤销" : "核对撤销"}</button>
  </>}>
    <p className="trade-scope">{order.number} · {order.channel} · {totals.quantity} 台 · {money(totals.amount)}</p>
    <p className="desk-note">整单撤销后，以下设备将恢复到销售前的库存状态。出库前已完成的配置变更仍会保留。</p>
    {order.items.map(item => <p className="trade-line" key={item.sn}>{item.model} · {item.sn} · {money(item.price)}</p>)}
    {review ? <><p className="trade-scope">撤销原因　{reason.trim()}</p><p className="desk-note">本次撤销仅用于当前页面演示。</p></>
      : <div className="desk-fields"><label className="desk-wide">撤销原因<textarea rows={2} required placeholder="请填写整单撤销原因" value={reason} onChange={event => setReason(event.target.value)} /></label></div>}
    {failed && <p className="sale-warning" role="alert">订单状态已变化，请返回出库历史核对。</p>}
  </ActionDialog>;
  return <ActionDialog wide title={`销售单 ${order.number}`} onClose={close} footer={<>
    {back && <button className="desk-secondary" onClick={back}>返回出库历史</button>}
    {back && reversible && <button className="desk-secondary" onClick={() => setCancel(true)}>撤销销售</button>}
    {!back && reversible && <IntentLink className="desk-secondary" href={entryHref("sale", { history: order.number })}>在出库历史中办理撤销</IntentLink>}
    {order.rental && <IntentLink className="desk-secondary" href={entryHref("rental", { orderKey: `order:${order.rental}` })}>查看租赁订单</IntentLink>}
    <button className="button button-primary work-action" onClick={close}>完成</button>
  </>}>
    <dl className="trade-summary">
      <div><dt>销售渠道</dt><dd>{order.channel}</dd></div>
      <div><dt>销售订单号</dt><dd>{order.orderNo}</dd></div>
      <div><dt>运单号 / 交付</dt><dd>{order.tracking}</dd></div>
      <div><dt>成交金额</dt><dd>{money(totals.amount)}</dd></div>
      <div><dt>出库成本</dt><dd>{money(totals.cost)}</dd></div>
      <div><dt>出库毛利</dt><dd>{money(totals.profit)}</dd></div>
    </dl>
    <h3 className="trade-scope">{order.date} · {order.warehouse} · {order.status}</h3>
    {order.remark && <p className="desk-note">整单备注　{order.remark}</p>}
    {cancelled && <p className="desk-note" role="status">已撤销 · {order.cancelReason || "2026-12-25 17:35:00 · 订单录入有误"}</p>}
    {linked && <p className="desk-note">已有后续售后业务，原销售单无法直接撤销。</p>}
    {order.rental && <p className="desk-note">买断撤销请从原租赁订单 {order.rental} 办理。</p>}
    {order.items.map(item => <div className="trade-line sale-detail-line" key={item.sn}>
      <span>{item.model}<small>{[item.code, item.sn, item.warehouse].filter(Boolean).join(" · ")}</small>
        {item.originalSpec && <small>原配置　{item.originalSpec}</small>}
        <small>{item.originalSpec && "出库配置　"}{item.spec}</small>
        {item.note && <small>设备备注　{item.note}</small>}
      </span>
      {item.exchange ? <span>换货交付<small>另计 1 台</small></span> : <span>{money(item.price)}<small>成本 {money(item.cost)}</small><small>毛利 {money(item.price - item.cost)}</small></span>}
      <div className="desk-actions">
        {item.service && <IntentLink href={entryHref("service", { recordId: item.service })}>售后单 {item.service}</IntentLink>}
        {!cancelled && !item.service && !order.rental && !item.exchange && <IntentLink href={entryHref("service", { sn: item.sn })}>登记售后</IntentLink>}
        {item.code && <IntentLink href={entryHref("history", { inventoryId: item.code })}>查看流转</IntentLink>}
      </div>
    </div>)}
  </ActionDialog>;
}

export function RecentSales({ number, close }: { number?: string; close: () => void }) {
  const saleOrders = useSaleOrders();
  const [record, setRecord] = useState(number);
  const selected = saleOrders.find(order => order.number === record);
  const [search, setSearch] = useState("");
  if (selected) return <SaleDetail order={selected} back={() => setRecord(undefined)} close={close} />;
  const orders = saleOrders.filter(order => matchItems(order, search).length);
  return <ActionDialog title="出库历史" wide onClose={close}>
    <div className="trade-picker"><ListSearch value={search} change={setSearch} placeholder="销售单号、物流单号、型号或 SN" /></div>
    {record && <p className="desk-note" role="status">当前演示中未找到销售单 {record}。</p>}
    {orders.map(order => <button key={order.number} className="trade-line trade-model" onClick={() => setRecord(order.number)}>
      <span>{order.number} · {order.channel}<small>{order.date} · {order.orderNo} · {order.items.map(item => item.sn).join("、")}</small></span>
      <span>{money(saleTotals(order.items).amount)}<small>{order.status}</small></span><ChevronRight size={15} />
    </button>)}
    {!orders.length && <TradeEmpty reset={() => setSearch("")} />}
  </ActionDialog>;
}

function matchItems(order: SaleOrder, search: string, warehouse = "") {
  const terms = search.trim().toLowerCase().split(/\s+/);
  return order.items.filter(item => {
    if (warehouse && item.warehouse !== warehouse) return false;
    const values = [order.number, order.orderNo, order.channel, order.tracking, item.sn, item.code, item.model, item.originalSpec, item.spec].join(" ").toLowerCase();
    return terms.every(term => values.includes(term));
  });
}

function summary(orders: SaleOrder[]) {
  return saleTotals(orders.filter(order => order.status === "有效销售").flatMap(order => order.items));
}

type Report = "日期" | "渠道" | "导出";

export function SalesRecords() {
  const { params } = usePageRoute();
  const { resume } = useWorkPages();
  const saleOrders = useSaleOrders();
  const [report, setReport] = useState<Report>();
  const search = params.get("search") || params.get("sn") || "";
  const machines = params.get("view") !== "orders";
  const channel = params.get("channel") || "";
  const warehouse = params.get("warehouseId") || "";
  const from = params.get("dateFrom") || "";
  const to = params.get("dateTo") || "";
  const status = params.get("status") || "";
  const selected = saleOrders.find(order => order.number === params.get("recordId"));
  const rangeError = [from, to].some(value => value && !validDate(value)) ? "请填写有效的销售日期。"
    : from && to && from > to ? "销售结束日期应晚于或等于开始日期。" : "";
  const matches = rangeError ? [] : saleOrders.filter(order => (!channel || order.channel === channel)
    && (!from || order.date >= from) && (!to || order.date <= to)
    && (!status || (status === "completed" ? order.status === "有效销售" : order.status === "已撤销")))
    .map(order => ({ ...order, items: matchItems(order, search, warehouse) })).filter(order => order.items.length);
  const rows = matches.flatMap(order => (machines ? order.items : order.items.slice(0, 1)).map(item => ({ order, item })));
  const totals = summary(matches);
  const count = `${rows.length} ${machines ? "条交付明细" : "张销售单"}`;
  const groups = report === "日期" ? "date" : "channel";
  const labels = Array.from(new Set(matches.map(order => order[groups])));

  function update(changes: Record<string, string>) {
    const url = new URL(window.location.href);
    if ("search" in changes) url.searchParams.delete("sn");
    for (const [name, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }
  function reset() {
    update({ search: "", channel: "", warehouseId: "", dateFrom: "", dateTo: "", status: "" });
  }

  return <>
    <div className="work-toolbar sale-record-tools">
      <div className="work-tabs" role="group" aria-label="销售记录视图">
        <button aria-pressed={machines} onClick={() => update({ view: "machines" })}>机器明细</button>
        <button aria-pressed={!machines} onClick={() => update({ view: "orders" })}>销售订单</button>
      </div>
      <ListSearch value={search} change={search => update({ search })} placeholder="型号、SN、销售或物流单号" />
      <button className="work-tool" disabled={!rows.length} onClick={() => setReport("导出")}><Download size={16} />导出</button>
      <IntentLink href={resume("sale")} className="button button-primary work-action"><Plus size={16} />销售出库</IntentLink>
    </div>
    <div className="sale-record-filters">
      <Choice label="销售渠道" options={["全部渠道", ...channels, "租赁买断"]} value={channel || "全部渠道"}
        onChange={value => update({ channel: value === "全部渠道" ? "" : value })} />
      <Choice label="出库仓库" options={["全部仓库", ...warehouseOptions]} value={warehouse || "全部仓库"}
        onChange={value => update({ warehouseId: value === "全部仓库" ? "" : value })} />
      <Choice label="订单状态" options={["全部状态", "有效销售", "已撤销"]} value={status ? (status === "completed" ? "有效销售" : "已撤销") : "全部状态"}
        onChange={value => update({ status: value === "有效销售" ? "completed" : value === "已撤销" ? "cancelled" : "" })} />
      <div className="sale-dates">
        <label><span className="sr-only">销售开始日期</span><DateField label="销售开始日期" value={from} onChange={dateFrom => update({ dateFrom })} /></label>
        <span>至</span>
        <label><span className="sr-only">销售结束日期</span><DateField label="销售结束日期" value={to} onChange={dateTo => update({ dateTo })} /></label>
      </div>
      <div className="desk-actions">
        <button className="work-tool" onClick={() => {
          const today = beijingDate();
          update({ dateFrom: today.slice(0, 8) + "01", dateTo: today });
        }}>本月</button>
        <button className="work-tool" onClick={reset}><RotateCcw size={14} />清空</button>
      </div>
    </div>
    {rangeError && <p className="sale-warning" role="alert">{rangeError}</p>}
    <div className="sale-metrics" aria-live="polite">
      <span>有效销售 <strong>{totals.quantity} 台</strong></span><span>成交金额 <strong>{money(totals.amount)}</strong></span>
      <span>成本 <strong>{money(totals.cost)}</strong></span><span>毛利 <strong>{money(totals.profit)}</strong></span>
      <div className="desk-actions">
        <button className="work-tool" disabled={!rows.length} onClick={() => setReport("日期")}>按日统计</button>
        <button className="work-tool" disabled={!rows.length} onClick={() => setReport("渠道")}>按渠道统计</button>
      </div>
    </div>
    <table className="work-table sale-ledger">
      <thead><tr>
        <th>{machines ? "设备 / SN" : "销售单 / 订单号"}</th><th className="sale-record-meta">渠道 / 出库仓</th>
        <th className="sale-record-date">{machines ? "销售单 / 日期" : "销售日期 / 台数"}</th>
        <th>成交金额</th><th className="sale-record-finance">成本 / 毛利</th><th>状态</th>
      </tr></thead>
      <tbody>{rows.map(({ order, item }) => {
        const line = saleTotals(machines ? [item] : order.items);
        const label = line.quantity ? money(line.amount) : "换货交付";
        return <tr key={order.number + item.sn}>
          <td><button className="trade-open" onClick={() => update({ recordId: order.number })}>
            <strong>{machines ? item.model : order.number}</strong><small>{machines ? item.sn : order.orderNo}</small>
            <small className="sale-mobile-meta">{order.channel} · {order.date}</small>
          </button></td>
          <td className="sale-record-meta">{order.channel}<small>{machines ? item.warehouse : warehouse || order.warehouse}</small></td>
          <td className="sale-record-date">{machines ? order.number : order.date}<small>{machines ? order.date : `${line.quantity} 台 · 换货 ${line.exchanges} 台`}</small></td>
          <td><strong>{label}</strong><small className="sale-mobile-meta">{order.status}</small></td>
          <td className="sale-record-finance">{line.quantity ? money(line.cost) : "—"}<small>{line.quantity ? money(line.profit) : "—"}</small></td>
          <td><span>{order.status}</span><ChevronRight size={15} aria-hidden /></td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && !rangeError && <TradeEmpty reset={reset} />}
    <p className="work-count">{count} · 撤销与换货交付不计入销售额，售后退款另计</p>
    {selected && <SaleDetail order={selected} close={() => update({ recordId: "" })} />}
    {report && <ActionDialog title={report === "导出" ? "核对导出范围" : `按${report}统计`} onClose={() => setReport(undefined)}
      footer={<button className="desk-secondary" onClick={() => setReport(undefined)}>{report === "导出" ? "结束预览" : "返回记录"}</button>}>
      {report === "导出" ? <>
        <p className="trade-scope">{machines ? "机器明细" : "销售订单"} · {count} · CSV</p>
        <p className="desk-note">{[from || "最早", "至", to || "最近", channel || "全部渠道", warehouse || "全部仓库", status ? (status === "completed" ? "有效销售" : "已撤销") : "全部状态", search].filter(Boolean).join("　")}</p>
        <p className="desk-note">当前筛选结果包含成交金额、成本和毛利。此处仅预览导出范围。</p>
      </> : <>
        <p className="desk-note">有效台数、成交金额与毛利 · 选择一项查看对应记录</p>
        {labels.map(label => {
          const group = summary(matches.filter(order => order[groups] === label));
          return <button key={label} className="trade-line trade-model" onClick={() => {
            update(groups === "date" ? { dateFrom: label, dateTo: label } : { channel: label });
            setReport(undefined);
          }}><span>{label}<small>{group.quantity} 台 · 成本 {money(group.cost)}</small></span>
            <span>{money(group.amount)}<small>毛利 {money(group.profit)}</small></span><ChevronRight size={15} /></button>;
        })}
      </>}
    </ActionDialog>}
  </>;
}
