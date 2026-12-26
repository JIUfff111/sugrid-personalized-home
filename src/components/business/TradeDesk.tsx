import { ChevronRight, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { DocumentForm } from "./DocumentForm";
import { ListSearch, NewOrder } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { channels } from "./directory-data";
import { TradeConfirmation, TradeEmpty } from "./trade-controls";
import { purchaseLedger, salesLedger, type Purchase } from "./trade-samples";
import { SupplierReturns } from "./trade-returns";

type TradeEntry = "orders" | "pending" | "purchase" | "sale" | "records" | "returns";

export function TradeDesk({ entry }: { entry: TradeEntry }) {
  const params = useSearchParams();
  if (entry === "purchase" || entry === "sale") return <DocumentForm key={params.toString()} entry={entry} />;
  if (entry === "records") return <SalesRecords />;
  if (entry === "returns") return <SupplierReturns />;
  return <PurchaseOrders entry={entry} />;
}

function PurchaseOrders({ entry }: { entry: "orders" | "pending" }) {
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") || params.get("supplier") || "");
  const term = search.trim().toLowerCase();
  const number = params.get("orderNumber") || params.get("recordId");
  const selected = purchaseLedger.find(row => row.number === number);
  const rows = purchaseLedger.filter(row => (entry === "orders" || row.draft) && (
    [row.supplier, row.number, row.external, row.warehouse].some(value => value.toLowerCase().includes(term))
    || row.items.some(item => [item.model, item.sn, item.code].some(value => value.toLowerCase().includes(term)))
  ));

  function close() {
    window.history.replaceState(null, "", entryHref(entry, { search }));
  }

  return <>
    <div className="work-toolbar trade-toolbar">
      <nav className="work-tabs" aria-label="采购状态">
        <IntentLink href={entryHref("orders", { search })} aria-current={entry === "orders" ? "page" : undefined}>全部订单</IntentLink>
        <IntentLink href={entryHref("pending", { search })} aria-current={entry === "pending" ? "page" : undefined}>待入库</IntentLink>
      </nav>
      <ListSearch value={search} change={setSearch} placeholder="供应商、单号、型号、编号或 SN" />
      <NewOrder />
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>供应商 / 采购单号</th><th className="trade-extra">入库仓库</th><th className="trade-date">采购日期</th>
        <th className="trade-quantity">采购数量</th><th className="trade-money">采购金额</th><th>入库状态</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const href = entryHref(entry, entry === "pending" ? { orderNumber: row.number, search } : { recordId: row.number, search });
        return <tr key={row.number}>
          <td>
            <IntentLink href={href} scroll={false}><strong>{row.supplier}</strong><small>{row.number}</small></IntentLink>
            <small className="trade-mobile">{row.quantity} 台 · ¥{row.amount}</small>
          </td>
          <td className="trade-extra">{row.warehouse}</td><td className="trade-date">{row.date}</td>
          <td className="trade-quantity">{row.quantity} 台</td><td className="trade-money">¥{row.amount}</td>
          <td>{row.draft ? "待入库" : "已入库"}<ChevronRight size={15} aria-hidden="true" /></td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && <TradeEmpty reset={() => setSearch("")} />}
    <p className="work-count" aria-live="polite">共 {rows.length} 张采购单</p>
    {number && (selected ? <PurchaseDetail key={number} order={selected} close={close} />
      : <ActionDialog title="采购单详情" onClose={close}><p role="status">未找到这张采购单，请检查单号。</p></ActionDialog>)}
  </>;
}

function PurchaseDetail({ order, close }: { order: Purchase; close: () => void }) {
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const term = search.trim().toLowerCase();
  const items = order.items.filter(item => [item.model, item.spec, item.sn, item.code].some(value => value.toLowerCase().includes(term)));
  if (action) return <TradeConfirmation action={action} close={() => setAction("")} print={action === "整单入库"}
    scope={`${order.number} · ${order.supplier} · ${order.warehouse}，整单 ${order.quantity} 台，采购金额 ¥${order.amount}。`} />;
  return (
    <ActionDialog wide title={`采购单 ${order.number}`} onClose={close} footer={order.draft ? <>
      <button type="button" className="trade-delete" onClick={() => setAction("删除草稿")}>删除草稿</button>
      <IntentLink className="desk-secondary" href={entryHref("purchase", { orderNumber: order.number })}>继续编辑草稿</IntentLink>
      <button type="button" className="button button-primary work-action" onClick={() => setAction("整单入库")}>核对入库</button>
    </> : <IntentLink className="desk-secondary" href={entryHref("print")}>查看标签模板</IntentLink>}>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{order.supplier}</dd></div>
        <div><dt>供应商订单号</dt><dd>{order.external}</dd></div>
        <div><dt>采购日期</dt><dd>{order.date}</dd></div>
        <div><dt>采购人</dt><dd>{order.buyer}</dd></div>
        <div><dt>入库仓库</dt><dd>{order.warehouse}</dd></div>
        <div><dt>采购金额</dt><dd>¥{order.amount}</dd></div>
      </dl>
      <div className="trade-detail-bar">
        <h3>{order.draft ? "待入库" : "已入库"} · {order.quantity} 台</h3>
        <ListSearch value={search} change={setSearch} placeholder="查找型号、配置、编号或 SN" />
      </div>
      {items.map(item => <div className="trade-line" key={item.sn}>
        <span>{item.model}<small>{item.spec}</small></span><span>{item.sn}<small>{item.code}</small></span><span>¥{item.price}</span>
      </div>)}
      {!items.length && <TradeEmpty reset={() => setSearch("")} />}
    </ActionDialog>
  );
}

function SalesRecords() {
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get("search") || params.get("sn") || "");
  const [channel, setChannel] = useState(params.get("channel") || "全部渠道");
  const [machines, setMachines] = useState(false);
  const [selected, setSelected] = useState<typeof salesLedger[number]>();
  const term = search.trim().toLowerCase();
  const rows = salesLedger.filter(order => channel === "全部渠道" || channel === order.channel).flatMap(order => {
    const matched = [order.number, order.warehouse, order.channel, order.status, order.tracking].some(value => value.toLowerCase().includes(term));
    const items = order.items.filter(item => matched || [item.code, item.model, item.sn].some(value => value.toLowerCase().includes(term)));
    return (machines ? items : items.slice(0, 1)).map(item => ({ order, item }));
  });

  return <>
    <div className="work-toolbar trade-toolbar">
      <div className="work-tabs" role="group" aria-label="销售记录视图">
        <button type="button" aria-pressed={!machines} onClick={() => setMachines(false)}>销售订单</button>
        <button type="button" aria-pressed={machines} onClick={() => setMachines(true)}>机器明细</button>
      </div>
      <div className="trade-channel"><Choice label="销售渠道" options={["全部渠道", ...channels]} value={channel} onChange={setChannel} /></div>
      <ListSearch value={search} change={setSearch} placeholder="订单号、型号或 SN" />
      <IntentLink href={entryHref("sale")} className="button button-primary work-action"><Plus size={17} />销售出库</IntentLink>
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>{machines ? "设备 / SN" : "销售订单 / 日期"}</th><th className="trade-extra">销售渠道</th>
        <th className="trade-date">出库仓库</th><th className="trade-quantity">{machines ? "销售单号" : "出库数量"}</th>
        <th className="trade-money">成交金额</th><th>订单状态</th>
      </tr></thead>
      <tbody>{rows.map(({ order, item }) => <tr key={order.number + item.sn}>
        <td><button type="button" className="trade-open" onClick={() => setSelected(order)}>
          <strong>{machines ? item.model : order.number}</strong><small>{machines ? item.sn : order.date}</small>
          <small className="trade-mobile">{order.channel} · ¥{machines ? item.price : order.amount}</small>
        </button></td>
        <td className="trade-extra">{order.channel}</td><td className="trade-date">{order.warehouse}</td>
        <td className="trade-quantity">{machines ? order.number : `${order.items.length} 台`}</td>
        <td className="trade-money">¥{machines ? item.price : order.amount}</td>
        <td>{order.status}<ChevronRight size={15} aria-hidden="true" /></td>
      </tr>)}</tbody>
    </table>
    {!rows.length && <TradeEmpty reset={() => { setSearch(""); setChannel("全部渠道"); }} />}
    <p className="work-count" aria-live="polite">共 {rows.length} {machines ? "条设备明细" : "张销售单"}</p>
    {selected && <ActionDialog wide title={`销售单 ${selected.number}`} onClose={() => setSelected(undefined)}>
      <dl className="trade-summary">
        <div><dt>销售渠道</dt><dd>{selected.channel}</dd></div>
        <div><dt>出库日期</dt><dd>{selected.date}</dd></div>
        <div><dt>运单号 / 交付</dt><dd>{selected.tracking}</dd></div>
        <div><dt>原成交金额</dt><dd>¥{selected.amount}</dd></div>
        <div><dt>原出库成本</dt><dd>¥{selected.cost}</dd></div>
        <div><dt>原出库毛利</dt><dd>¥{selected.margin}</dd></div>
      </dl>
      <h3 className="trade-scope">{selected.warehouse} · {selected.status}</h3>
      {selected.items.map(item => <div className="trade-line" key={item.code}>
        <span>{item.model} · ¥{item.price}<small>{item.spec}</small><small>{item.code} · {item.sn}</small></span>
        {item.service && <IntentLink href={entryHref("service", { recordId: item.service })}>售后单 {item.service}</IntentLink>}
        <IntentLink href={entryHref("history", { inventoryId: item.code })}>查看流转</IntentLink>
      </div>)}
    </ActionDialog>}
  </>;
}
