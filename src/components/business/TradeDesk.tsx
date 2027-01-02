import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { PurchaseListData } from "@/modules/purchases/read";
import { entryHref } from "../original-home/home-entries";
import { usePageRoute } from "../original-home/page-route";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { IntentLink } from "../original-home/IntentLink";
import { DateField } from "./DateField";
import { CopyValue, DeviceNumbers } from "./CopyValue";
import { DocumentForm } from "./DocumentForm";
import { ListSearch, NewOrder } from "./ListTools";
import { PurchaseForm } from "./PurchaseForm";
import { productName } from "@/lib/product";
import { PurchaseRecord } from "./PurchaseRecord";
import { SalesRecords } from "./SalesRecords";
import { Choice } from "./WorkControls";
import { money } from "./purchase-model";
import { TradeEmpty } from "./trade-controls";
import { SupplierReturns } from "./trade-returns";

type TradeEntry = "orders" | "pending" | "purchase" | "sale" | "records" | "returns";

export function TradeDesk({ entry }: { entry: TradeEntry }) {
  if (entry === "sale") return <DocumentForm />;
  if (entry === "records") return <SalesRecords />;
  if (entry === "returns") return <SupplierReturns />;
  if (entry === "purchase") return <PurchaseForm />;
  return <PurchaseOrders entry={entry} />;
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

function ledgerRow(order: PurchaseListData["items"][number]) {
  const sample = order.sample;
  let subtitle: ReactNode = order.warehouseName;
  if (sample?.matched) {
    subtitle = sample.sn || sample.itemNumber ? <DeviceNumbers sn={sample.sn} code={sample.itemNumber} /> : "待补 SN";
  }
  return {
    id: order.id, supplier: order.supplierName, number: order.purchaseNo, date: order.purchaseDate,
    quantity: order.totalQuantity, amount: money(order.totalAmount), draft: !order.isInbounded,
    model: sample ? productName(sample) : "暂无设备明细",
    subtitle,
  };
}

function PurchaseOrders({ entry }: { entry: "orders" | "pending" }) {
  const { params } = usePageRoute();
  const [deleted, setDeleted] = useState("");
  const fields = listFilters(params);
  const { search, supplierId, purchaseDateFrom: from, purchaseDateTo: to, amountMin: minimum, amountMax: maximum } = fields;
  const filterCount = [supplierId, from, to, minimum, maximum].filter(Boolean).length;
  const [filters, setFilters] = useState(filterCount > 0);
  const recordId = params.get("recordId");
  const receivedOnly = entry === "orders" && params.get("status") === "received";
  const status = entry === "pending" ? "pending" : receivedOnly ? "received" : "";
  const page = params.get("page") || "";
  const pageSize = params.get("pageSize") || "";
  const query = { ...fields, pageSize };
  const scoped = { ...query, status, page };
  const isInbounded = entry === "pending" ? "0" : receivedOnly ? "1" : "";
  const request = new URLSearchParams({ ...fields, page, pageSize, isInbounded });
  const { data, loading, error, retry } = useWorkspaceData<PurchaseListData>(`/api/purchase-orders?${request}`);
  const rows = data?.items.map(ledgerRow) ?? [];
  const summary = data?.summary;
  const options = data?.suppliers ?? [];
  const supplierNames = new Map(options.map(({ id, name }) => [id, name]));
  const supplier = supplierNames.get(supplierId) || (supplierId ? "已选供应商" : "");

  function change(values: Record<string, string>) {
    window.history.replaceState(null, "", entryHref(entry, { ...scoped, page: "", ...values }));
  }

  function close() {
    window.history.replaceState(null, "", entryHref(entry, scoped));
  }

  function reset() {
    window.history.replaceState(null, "", entryHref(entry, { status }));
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
      <NewOrder />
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
      {summary && <><span>{summary.orderCount} 张采购单</span><span>{summary.machineCount} 台</span>
        <strong>¥{money(summary.totalAmount)}</strong></>}
      {deleted && <span role="status">已删除草稿 {deleted}</span>}
    </div>
    <table className="work-table trade-ledger">
      <thead><tr>
        <th>供应商 / 采购单号</th><th className="trade-extra">设备型号</th>{sortable("purchaseDate", "采购日期")}
        <th className="trade-quantity">数量</th>{sortable("totalAmount", "采购金额")}<th>入库状态</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const href = entryHref(entry, { ...scoped, recordId: row.id });
        return <tr key={row.id}>
          <td>
            <IntentLink href={href} scroll={false}><strong>{row.supplier}</strong></IntentLink>
            <small><CopyValue label="采购单号" value={row.number} /></small>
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
    {recordId !== null && <PurchaseRecord key={recordId} id={recordId} search={search} close={close}
      onDeleted={number => { setDeleted(number); close(); }} />}
  </>;
}
