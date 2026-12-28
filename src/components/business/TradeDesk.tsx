import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import type { PurchaseListData } from "@/modules/purchases/read";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { useWorkPages } from "../original-home/WorkPages";
import { IntentLink } from "../original-home/IntentLink";
import { useInventoryPreview } from "./use-inventory-preview";
import { BatchLabels } from "./BatchLabels";
import { DateField } from "./DateField";
import { DocumentForm } from "./DocumentForm";
import { ListSearch, NewOrder } from "./ListTools";
import { PurchaseForm } from "./PurchaseForm";
import { PurchaseRecord, productName } from "./PurchaseRecord";
import { SalesRecords } from "./SalesRecords";
import { ActionDialog, Choice } from "./WorkControls";
import { suppliers } from "./directory-data";
import { money, received, type PurchaseOrder as Purchase } from "./purchase-model";
import { TradeEmpty } from "./trade-controls";
import { SupplierReturns } from "./trade-returns";
import { deletePurchaseDraft, usePurchaseOrders } from "./use-purchase-preview";

type TradeEntry = "orders" | "pending" | "purchase" | "sale" | "records" | "returns";

export function TradeDesk({ entry }: { entry: TradeEntry }) {
  const { params } = usePageRoute();
  const { testMode } = useSession();
  if (entry === "sale") return <DocumentForm />;
  if (entry === "records") return <SalesRecords />;
  if (entry === "returns") return <SupplierReturns />;
  if (entry === "purchase" && !params.has("recordId")) {
    return testMode ? <PurchaseForm /> : <div className="work-empty" role="status">新增采购暂未开放
      <IntentLink className="profile-link" href={entryHref("orders")}>查看采购订单</IntentLink>
    </div>;
  }
  // A real record ID always takes precedence, including missing or deleted orders.
  const preview = testMode && !params.has("recordId") && (params.get("preview") === "1" || params.has("orderNumber"));
  const scope = entry === "pending" ? "pending" : "orders";
  return preview ? <PreviewOrders entry={scope} /> : <PurchaseOrders entry={scope} />;
}

function amount(row: Purchase) {
  return Number(row.amount.replaceAll(",", ""));
}

function matchesMachine(item: Purchase["items"][number], term: string) {
  return [item.model, item.sn, item.code, item.spec, item.type].some(value => value.toLowerCase().includes(term));
}

type OrderEntry = "orders" | "pending";

function PreviewOrders({ entry }: { entry: OrderEntry }) {
  const orders = usePurchaseOrders();
  return <PurchaseOrders entry={entry} samples={orders} />;
}

function listFilters(params: URLSearchParams) {
  return {
    search: params.get("search") || params.get("sn") || "",
    supplierId: params.get("supplierId") || "",
    purchaseDateFrom: params.get("purchaseDateFrom") || "", purchaseDateTo: params.get("purchaseDateTo") || "",
    amountMin: params.get("amountMin") || "", amountMax: params.get("amountMax") || "",
    sortBy: params.get("sortBy") || "purchaseDate", sortDir: params.get("sortDir") || "desc",
  };
}

function sampleLedger(orders: Purchase[], status: string, query: ReturnType<typeof listFilters>) {
  const { supplierId, purchaseDateFrom: from, purchaseDateTo: to, amountMin: minimum, amountMax: maximum } = query;
  const term = query.search.trim().toLowerCase();
  const rows = orders.filter(row => {
    if (status === "pending" && !row.draft || status === "received" && row.draft) return false;
    if (supplierId && row.supplier !== supplierId) return false;
    if (from && row.date < from || to && row.date > to) return false;
    if (minimum && amount(row) < Number(minimum) || maximum && amount(row) > Number(maximum)) return false;
    return [row.supplier, row.number, row.external, row.warehouse, row.buyer].some(value => value.toLowerCase().includes(term))
      || row.items.some(item => matchesMachine(item, term));
  }).sort((a, b) => {
    const difference = query.sortBy === "purchaseDate" ? a.date.localeCompare(b.date) : amount(a) - amount(b);
    return query.sortDir === "asc" ? difference : -difference;
  });
  return {
    summary: {
      orderCount: rows.length, machineCount: rows.reduce((total, order) => total + order.quantity, 0),
      totalAmount: rows.reduce((total, order) => total + Math.round(amount(order) * 100), 0) / 100,
    },
    rows: rows.map(row => {
      const match = term ? row.items.find(item => matchesMachine(item, term)) : undefined;
      return {
        ...row, id: row.number, model: match?.model || row.items[0]?.model,
        subtitle: match ? [match.sn, match.code].filter(Boolean).join(" · ") || "待补 SN" : row.warehouse,
      };
    }),
  };
}

function ledgerRow(order: PurchaseListData["items"][number]) {
  const sample = order.sample;
  return {
    id: order.id, supplier: order.supplierName, number: order.purchaseNo, date: order.purchaseDate,
    quantity: order.totalQuantity, amount: money(order.totalAmount), draft: !order.isInbounded,
    model: sample ? productName(sample) : "暂无设备明细",
    subtitle: sample?.matched ? [sample.sn, sample.itemNumber].filter(Boolean).join(" · ") || "待补 SN" : order.warehouseName,
  };
}

function PurchaseOrders({ entry, samples }: { entry: OrderEntry; samples?: Purchase[] }) {
  const { params } = usePageRoute();
  const { state, finish } = useWorkPages();
  const { testMode } = useSession();
  const [deleted, setDeleted] = useState("");
  const fields = listFilters(params);
  if (samples && !fields.supplierId) fields.supplierId = params.get("supplier") || "";
  const { search, supplierId, purchaseDateFrom: from, purchaseDateTo: to, amountMin: minimum, amountMax: maximum } = fields;
  const filterCount = [supplierId, from, to, minimum, maximum].filter(Boolean).length;
  const [filters, setFilters] = useState(filterCount > 0);
  const recordId = params.get("recordId");
  const number = samples && (params.get("orderNumber") || params.get("previewNumber"));
  const selected = samples?.find(row => row.number === number);
  const editing = state.pages.find(page => page.id === `draft:${number}`);
  const receivedOnly = entry === "orders" && params.get("status") === "received";
  const status = entry === "pending" ? "pending" : receivedOnly ? "received" : "";
  const page = params.get("page") || "";
  const pageSize = params.get("pageSize") || "";
  const query = { ...fields, pageSize, preview: samples ? "1" : "" };
  const scoped = { ...query, status, page };
  const isInbounded = entry === "pending" ? "0" : receivedOnly ? "1" : "";
  const request = new URLSearchParams({ ...fields, page, pageSize, isInbounded });
  const { data, loading, error, retry } = useWorkspaceData<PurchaseListData>(samples ? null : `/api/purchase-orders?${request}`);
  const preview = samples && sampleLedger(samples, status, fields);
  const rows = preview?.rows ?? data?.items.map(ledgerRow) ?? [];
  const summary = preview?.summary ?? data?.summary;
  const options = samples ? suppliers.map(name => ({ id: name, name })) : data?.suppliers ?? [];
  const supplierNames = new Map(options.map(({ id, name }) => [id, name]));
  const supplier = supplierNames.get(supplierId) || (supplierId ? "已选供应商" : "");

  function change(values: Record<string, string>) {
    window.history.replaceState(null, "", entryHref(entry, { ...scoped, page: "", ...values }));
  }

  function close() {
    window.history.replaceState(null, "", entryHref(entry, scoped));
  }

  function reset() {
    window.history.replaceState(null, "", entryHref(entry, { status, preview: query.preview }));
  }

  function sortable(field: string, label: string) {
    const active = fields.sortBy === field;
    const ascending = fields.sortDir === "asc";
    const Icon = !active ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
    return <th className={field === "purchaseDate" ? "trade-date" : "trade-money"} aria-sort={active ? (ascending ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => change({ sortBy: field, sortDir: active && !ascending ? "asc" : "desc" })}>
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
      <ListSearch value={search} change={search => change({ search })} placeholder="供应商、单号、型号、编号或 SN" />
      <button type="button" className="work-tool" aria-expanded={filters} onClick={() => setFilters(!filters)}>
        <SlidersHorizontal size={16} />筛选{filterCount > 0 && ` · ${filterCount}`}
      </button>
      {samples ? <NewOrder /> : testMode && <IntentLink className="work-tool" href={entryHref("orders", { preview: "1" })}>演示单据</IntentLink>}
    </div>
    {filters && <div className="desk-fields purchase-filters">
      <label>供应商<Choice label="供应商" options={["", ...supplierNames.values()]} placeholder="全部供应商" value={supplier}
        onChange={name => change({ supplierId: options.find(item => item.name === name)?.id || "" })} /></label>
      <label>采购日期从<DateField label="采购日期从" value={from} onChange={purchaseDateFrom => change({ purchaseDateFrom })} /></label>
      <label>采购日期至<DateField label="采购日期至" value={to} onChange={purchaseDateTo => change({ purchaseDateTo })} /></label>
      <label>最低金额<input inputMode="decimal" value={minimum} onChange={event => change({ amountMin: event.target.value })} placeholder="不限" /></label>
      <label>最高金额<input inputMode="decimal" value={maximum} onChange={event => change({ amountMax: event.target.value })} placeholder="不限" /></label>
      <button type="button" onClick={reset}>重置</button>
    </div>}
    <div className="purchase-result" aria-live="polite">
      {samples && <><span>演示单据</span><IntentLink className="profile-link" href={entryHref("orders")}>返回采购记录</IntentLink></>}
      {summary && <><span>{summary.orderCount} 张采购单</span><span>{summary.machineCount} 台</span>
        <strong>¥{money(summary.totalAmount)}</strong></>}
      {deleted && <span role="status">已从本次预览移除草稿 {deleted}</span>}
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>供应商 / 采购单号</th><th className="trade-extra">设备型号</th>{sortable("purchaseDate", "采购日期")}
        <th className="trade-quantity">数量</th>{sortable("totalAmount", "采购金额")}<th>入库状态</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const href = entryHref(entry, samples ? { ...scoped, previewNumber: row.number } : { ...scoped, recordId: row.id });
        return <tr key={row.id}>
          <td>
            <IntentLink href={href} scroll={false}><strong>{row.supplier}</strong><small>{row.number}</small></IntentLink>
            <small className="trade-mobile">{row.quantity} 台 · ¥{row.amount}</small>
          </td>
          <td className="trade-extra">{row.model}<small>{row.subtitle}</small></td>
          <td className="trade-date">{row.date}</td><td className="trade-quantity">{row.quantity} 台</td>
          <td className="trade-money">¥{row.amount}</td><td>{row.draft ? "待入库" : "已入库"}<ChevronRight size={15} aria-hidden="true" /></td>
        </tr>;
      })}</tbody>
    </table>
    {loading && <div className="work-empty" role="status">正在读取采购单…</div>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button><button onClick={reset}>重置</button></div>}
    {summary && !rows.length && (filterCount || search ? <TradeEmpty reset={reset} /> : <div className="work-empty" role="status">
      {entry === "pending" ? "暂无待入库采购单" : receivedOnly ? "暂无已入库采购单" : "暂无采购单"}
    </div>)}
    {data && data.total > 0 && <nav className="stock-pages" aria-label="采购单分页">
      <span>共 {data.total} 张采购单</span>
      <Choice label="每页条数" value={`每页 ${data.pageSize} 张`} options={[20, 50, 100].map(size => `每页 ${size} 张`)}
        onChange={size => change({ pageSize: size.split(" ")[1] })} />
      <button className="icon-button" aria-label="上一页" disabled={data.page <= 1} onClick={() => change({ page: String(data.page - 1) })}><ChevronLeft size={16} /></button>
      <span>{data.page} / {data.totalPages}</span>
      <button className="icon-button" aria-label="下一页" disabled={data.page >= data.totalPages} onClick={() => change({ page: String(data.page + 1) })}><ChevronRight size={16} /></button>
    </nav>}
    {!samples && recordId !== null && <PurchaseRecord key={recordId} id={recordId} search={search} close={close} />}
    {number && (selected ? <PurchaseDetail key={number} order={selected} term={search.trim().toLowerCase()} close={close} dirty={!!editing?.dirty} remove={() => {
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
      <IntentLink className="desk-secondary" href={entryHref("history", { configSearch: order.number })}>查看演示流转</IntentLink>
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
