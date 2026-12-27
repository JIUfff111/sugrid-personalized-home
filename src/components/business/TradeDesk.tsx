import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useContext, useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { PageRoute, useWorkPages } from "../original-home/WorkPages";
import { IntentLink } from "../original-home/IntentLink";
import { useInventoryPreview } from "./use-inventory-preview";
import { BatchLabels } from "./BatchLabels";
import { DateField } from "./DateField";
import { DocumentForm } from "./DocumentForm";
import { ListSearch, NewOrder } from "./ListTools";
import { PurchaseForm } from "./PurchaseForm";
import { SalesRecords } from "./SalesRecords";
import { ActionDialog, Choice } from "./WorkControls";
import { suppliers } from "./directory-data";
import { money, received, type PurchaseOrder as Purchase } from "./purchase-model";
import { TradeEmpty } from "./trade-controls";
import { SupplierReturns } from "./trade-returns";
import { deletePurchaseDraft, usePurchaseOrders } from "./use-purchase-preview";

type TradeEntry = "orders" | "pending" | "purchase" | "sale" | "records" | "returns";

function SalePage() {
  const params = useSearchParams();
  return <DocumentForm key={params.toString()} />;
}

export function TradeDesk({ entry }: { entry: TradeEntry }) {
  if (entry === "purchase") return <PurchaseForm />;
  if (entry === "sale") return <SalePage />;
  if (entry === "records") return <SalesRecords />;
  if (entry === "returns") return <SupplierReturns />;
  return <PurchaseOrders entry={entry} />;
}

function amount(row: Purchase) {
  return Number(row.amount.replaceAll(",", ""));
}

function matchesMachine(item: Purchase["items"][number], term: string) {
  return [item.model, item.sn, item.code, item.spec, item.type].some(value => value.toLowerCase().includes(term));
}

function PurchaseOrders({ entry }: { entry: "orders" | "pending" }) {
  const { params } = useContext(PageRoute)!;
  const { state, finish } = useWorkPages();
  const orders = usePurchaseOrders();
  const [deleted, setDeleted] = useState("");
  const [search, setSearch] = useState(params.get("search") || params.get("sn") || "");
  const [supplier, setSupplier] = useState(params.get("supplier") || "");
  const [from, setFrom] = useState(params.get("purchaseDateFrom") || "");
  const [to, setTo] = useState(params.get("purchaseDateTo") || "");
  const [minimum, setMinimum] = useState(params.get("amountMin") || "");
  const [maximum, setMaximum] = useState(params.get("amountMax") || "");
  const [filters, setFilters] = useState(!!(supplier || from || to || minimum || maximum));
  const [sort, setSort] = useState({ field: "date", ascending: false });
  const term = search.trim().toLowerCase();
  const number = params.get("orderNumber") || params.get("recordId");
  const selected = orders.find(row => row.number === number);
  const editing = state.pages.find(page => page.id === `draft:${number}`);
  const receivedOnly = entry === "orders" && params.get("status") === "received";
  const rows = orders.filter(row => {
    if (entry === "pending" && !row.draft || receivedOnly && row.draft) return false;
    if (supplier && row.supplier !== supplier) return false;
    if (from && row.date < from || to && row.date > to) return false;
    if (minimum && amount(row) < Number(minimum) || maximum && amount(row) > Number(maximum)) return false;
    return [row.supplier, row.number, row.external, row.warehouse, row.buyer].some(value => value.toLowerCase().includes(term))
      || row.items.some(item => matchesMachine(item, term));
  }).sort((a, b) => {
    const difference = sort.field === "date" ? a.date.localeCompare(b.date) : amount(a) - amount(b);
    return sort.ascending ? difference : -difference;
  });
  const query = { search, supplier, purchaseDateFrom: from, purchaseDateTo: to, amountMin: minimum, amountMax: maximum };
  const scoped = { ...query, status: receivedOnly ? "received" : "" };
  const filterCount = [supplier, from, to, minimum, maximum].filter(Boolean).length;

  function close() {
    window.history.replaceState(null, "", entryHref(entry, scoped));
  }

  function reset() {
    setSearch(""); setSupplier(""); setFrom(""); setTo(""); setMinimum(""); setMaximum("");
    window.history.replaceState(null, "", entryHref(entry));
  }

  function sortable(field: string, label: string) {
    const active = sort.field === field;
    const Icon = !active ? ArrowUpDown : sort.ascending ? ArrowUp : ArrowDown;
    return <th className={field === "date" ? "trade-date" : "trade-money"} aria-sort={active ? (sort.ascending ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => setSort({ field, ascending: active && !sort.ascending })}>
        {label}<Icon size={14} aria-hidden />
      </button>
    </th>;
  }

  return <>
    <div className="work-toolbar trade-toolbar purchase-order-tools">
      <nav className="work-tabs" aria-label="采购状态">
        <IntentLink href={entryHref("orders", query)} aria-current={entry === "orders" && !receivedOnly ? "page" : undefined}>全部订单</IntentLink>
        <IntentLink href={entryHref("pending", query)} aria-current={entry === "pending" ? "page" : undefined}>待入库</IntentLink>
        <IntentLink href={entryHref("orders", { ...query, status: "received" })} aria-current={receivedOnly ? "page" : undefined}>已入库</IntentLink>
      </nav>
      <ListSearch value={search} change={setSearch} placeholder="供应商、单号、型号、编号或 SN" />
      <button type="button" className="work-tool" aria-expanded={filters} onClick={() => setFilters(!filters)}>
        <SlidersHorizontal size={16} />筛选{filterCount > 0 && ` · ${filterCount}`}
      </button>
      <NewOrder />
    </div>
    {filters && <div className="desk-fields purchase-filters">
      <label>供应商<Choice label="供应商" options={["", ...suppliers]} placeholder="全部供应商" value={supplier} onChange={setSupplier} /></label>
      <label>采购日期从<DateField label="采购日期从" value={from} onChange={setFrom} /></label>
      <label>采购日期至<DateField label="采购日期至" value={to} onChange={setTo} /></label>
      <label>最低金额<input inputMode="decimal" value={minimum} onChange={event => setMinimum(event.target.value)} placeholder="不限" /></label>
      <label>最高金额<input inputMode="decimal" value={maximum} onChange={event => setMaximum(event.target.value)} placeholder="不限" /></label>
      <button type="button" onClick={reset}>重置</button>
    </div>}
    <div className="purchase-result" aria-live="polite">
      <span>{rows.length} 张采购单</span><span>{rows.reduce((total, order) => total + order.quantity, 0)} 台</span>
      <strong>¥{money(rows.reduce((total, order) => total + Math.round(amount(order) * 100), 0) / 100)}</strong>
      {deleted && <span role="status">已从本次预览移除草稿 {deleted}</span>}
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>供应商 / 采购单号</th><th className="trade-extra">设备型号</th>{sortable("date", "采购日期")}
        <th className="trade-quantity">数量</th>{sortable("amount", "采购金额")}<th>入库状态</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const match = term ? row.items.find(item => matchesMachine(item, term)) : undefined;
        const href = entryHref(entry, entry === "pending" ? { ...scoped, orderNumber: row.number } : { ...scoped, recordId: row.number });
        return <tr key={row.number}>
          <td>
            <IntentLink href={href} scroll={false}><strong>{row.supplier}</strong><small>{row.number}</small></IntentLink>
            <small className="trade-mobile">{row.quantity} 台 · ¥{row.amount}</small>
          </td>
          <td className="trade-extra">{match?.model || row.items[0].model}<small>{match ? [match.sn, match.code].filter(Boolean).join(" · ") || "待补 SN" : row.warehouse}</small></td>
          <td className="trade-date">{row.date}</td><td className="trade-quantity">{row.quantity} 台</td>
          <td className="trade-money">¥{row.amount}</td><td>{row.draft ? "待入库" : "已入库"}<ChevronRight size={15} aria-hidden="true" /></td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && <TradeEmpty reset={reset} />}
    {number && (selected ? <PurchaseDetail key={number} order={selected} term={term} close={close} dirty={!!editing?.dirty} remove={() => {
      if (editing) finish(editing.id);
      deletePurchaseDraft(selected);
      setDeleted(selected.number);
      close();
    }} />
      : <ActionDialog title="采购单详情" onClose={close}><p role="status">未找到这张采购单，请检查单号。</p></ActionDialog>)}
  </>;
}

function PurchaseDetail({ order, term, close, remove, dirty }: {
  order: Purchase; term: string; close: () => void; remove: () => void; dirty: boolean;
}) {
  const [search, setSearch] = useState(order.items.some(item => matchesMachine(item, term)) ? term : "");
  const [action, setAction] = useState<"delete" | "labels">();
  const items = order.items.filter(item => matchesMachine(item, search.trim().toLowerCase()));
  const linked = received.some(item => item.number === order.number);
  const stock = useInventoryPreview();
  const canReturn = linked && stock.some(item => item.code === order.items[0].code && item.business.includes("supplierReturns"));
  const back = () => setAction(undefined);
  if (action === "labels") return <BatchLabels items={order.items} onClose={back} />;
  if (action === "delete" && order.draft) return <ActionDialog title="删除采购草稿" onClose={back} footer={<>
    <button className="desk-secondary" onClick={back}>取消</button>
    <button className="desk-secondary trade-delete" onClick={remove}>确认删除</button>
  </>}>
    <p className="trade-scope">{order.number} · {order.supplier} · {order.warehouse}，整单 {order.quantity} 台，采购金额 ¥{order.amount}。</p>
    <p className="desk-note">确认后将从本次预览的采购订单与待入库清单中移除整张草稿。</p>
    {dirty && <p className="desk-note">此单有未保存的修改，删除草稿将同时放弃这些修改并关闭工作页。</p>}
  </ActionDialog>;
  return (
    <ActionDialog wide title={`采购单 ${order.number}`} onClose={close} footer={order.draft ? <>
      <button type="button" className="trade-delete" onClick={() => setAction("delete")}>删除草稿</button>
      <IntentLink className="desk-secondary" href={entryHref("purchase", { orderNumber: order.number })}>继续编辑草稿</IntentLink>
      <IntentLink className="button button-primary work-action" href={entryHref("purchase", { orderNumber: order.number, review: "1" })}>核对入库</IntentLink>
    </> : order.preview ? <>
      <IntentLink className="desk-secondary" href={entryHref("devices", { configSearch: order.number })}>查看本单设备</IntentLink>
      <button type="button" className="button button-primary work-action" onClick={() => setAction("labels")}>预览本单标签</button>
    </> : linked ? <>
      {canReturn && <IntentLink className="desk-secondary" href={entryHref("returns", { inventoryId: order.items[0].code })}>申请退货</IntentLink>}
      <IntentLink className="desk-secondary" href={`/settings/print/preview?ids=${order.items[0].code}`}>标签预览</IntentLink>
    </> : <IntentLink className="desk-secondary" href={entryHref("print")}>查看标签模板</IntentLink>}>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{order.supplier}</dd></div>
        <div><dt>供应商订单号</dt><dd>{order.external || "未填写"}</dd></div>
        <div><dt>采购日期</dt><dd>{order.date}</dd></div>
        <div><dt>采购人</dt><dd>{order.buyer}</dd></div>
        <div><dt>入库仓库</dt><dd>{order.warehouse}</dd></div>
        <div><dt>采购金额</dt><dd>¥{order.amount}</dd></div>
      </dl>
      {order.note && <p className="trade-scope">整单备注　{order.note}</p>}
      <div className="trade-detail-bar">
        <h3>{order.draft ? "待入库" : "已入库"} · {order.quantity} 台</h3>
        <ListSearch value={search} change={setSearch} placeholder="查找型号、配置、编号或 SN" />
      </div>
      {items.map((item, index) => <div className="trade-line" key={item.code || item.sn || index}>
        <span>{item.model}<small>{item.spec}</small>{item.note && <small>{item.note}</small>}</span>
        <span>{item.sn || "待补 SN"}<small>{item.code}</small></span>
        <span>{item.price.trim() ? `¥${item.price}` : order.draft ? "待补价" : "¥0.00"}</span>
        {(linked || order.preview && !order.draft) && <IntentLink href={entryHref("history", { inventoryId: item.code })}>查看流转</IntentLink>}
      </div>)}
      {!items.length && <TradeEmpty reset={() => setSearch("")} />}
    </ActionDialog>
  );
}
