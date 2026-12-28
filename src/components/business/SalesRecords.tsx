import { ChevronLeft, ChevronRight, Download, Plus, RotateCcw } from "lucide-react";
import { usePageRoute } from "../original-home/page-route";
import { useWorkPages } from "../original-home/WorkPages";
import { useState } from "react";
import { IntentLink } from "../original-home/IntentLink";
import type { SalesRecords as Records } from "@/modules/sales/types";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { DateField } from "./DateField";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { SaleDetail } from "./SaleDetail";
import { beijingDate, validDate } from "./business-time";
import { money, warehouseChoices } from "./sale-entry";
import { TradeEmpty } from "./trade-controls";

type Report = "日期" | "渠道" | "导出";

export function SalesRecords() {
  const { params } = usePageRoute();
  const { resume } = useWorkPages();
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [report, setReport] = useState<Report>();
  const search = params.get("search") || params.get("sn") || "";
  const machines = params.get("view") !== "orders";
  const channel = params.get("channel") || "";
  const warehouse = params.get("warehouseId") || "";
  const from = params.get("dateFrom") || "";
  const to = params.get("dateTo") || "";
  const status = params.get("status") || "";
  const selected = params.get("recordId");
  const rangeError = [from, to].some(value => value && !validDate(value)) ? "请填写有效的销售日期。"
    : from && to && from > to ? "销售结束日期应晚于或等于开始日期。" : "";
  const query = new URLSearchParams(params);
  query.delete("recordId");
  query.delete("sn");
  query.delete("id");
  query.delete("format");
  query.set("view", machines ? "machines" : "orders");
  query.set("search", search);
  const { data, loading, error, retry } = useWorkspaceData<Records>(rangeError ? null : `/api/sales/records?${query}`);
  const totals = data?.summary;
  const rows = data?.items ?? [];
  const warehouses = warehouseChoices(data?.warehouses ?? []);
  const warehouseName = warehouses.find(site => site.id === warehouse)?.label || "";
  const count = `${data?.total ?? 0} ${machines ? "条交付明细" : "张销售单"}`;
  const groups = report === "日期" ? data?.byDate : data?.byChannel;

  async function download() {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const response = await fetch(`/api/sales/records?${query}&format=csv`, { cache: "no-store" });
      if (response.status === 401) window.dispatchEvent(new Event("auth-session-invalid"));
      if (!response.ok || !response.headers.get("Content-Type")?.includes("text/csv")) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error?.message || "导出失败，请重试");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `销售${machines ? "明细" : "订单"}-${beijingDate()}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setReport(undefined);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "导出失败，请重试");
    } finally {
      setExporting(false);
    }
  }

  function update(changes: Record<string, string>) {
    const url = new URL(window.location.href);
    if (!("page" in changes || "recordId" in changes)) url.searchParams.delete("page");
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
      <button className="work-tool" disabled={!rows.length} onClick={() => { setExportError(""); setReport("导出"); }}><Download size={16} />导出</button>
      <IntentLink href={resume("sale")} className="button button-primary work-action"><Plus size={16} />销售出库</IntentLink>
    </div>
    <div className="sale-record-filters">
      <Choice label="销售渠道" placeholder="全部渠道" options={["", ...(data?.channels ?? [])]} value={channel}
        onChange={value => update({ channel: value })} />
      <Choice label="出库仓库" placeholder="全部仓库" options={["", ...warehouses.map(site => site.label)]} value={warehouseName}
        onChange={label => update({ warehouseId: warehouses.find(site => site.label === label)?.id || "" })} />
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
    {totals && <div className="sale-metrics" aria-live="polite">
      <span>有效销售 <strong>{totals.quantity} 台</strong></span><span>成交金额 <strong>{money(totals.amount)}</strong></span>
      <span>成本 <strong>{money(totals.cost)}</strong></span><span>毛利 <strong>{money(totals.profit)}</strong></span>
      <div className="desk-actions">
        <button className="work-tool" disabled={!rows.length} onClick={() => setReport("日期")}>按日统计</button>
        <button className="work-tool" disabled={!rows.length} onClick={() => setReport("渠道")}>按渠道统计</button>
      </div>
    </div>}
    <table className="work-table sale-ledger">
      <thead><tr>
        <th>{machines ? "设备 / SN" : "销售单 / 订单号"}</th><th className="sale-record-meta">渠道 / 出库仓</th>
        <th className="sale-record-date">{machines ? "销售单 / 日期" : "销售日期 / 台数"}</th>
        <th>成交金额</th><th className="sale-record-finance">成本 / 毛利</th><th>状态</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const machine = "recordId" in row;
        const line = machine ? { amount: row.sellingPrice, cost: row.purchasePrice, profit: row.profit } : row;
        const exchange = machine && row.itemType === "exchange";
        const statusLabel = row.status === "completed" ? "有效销售" : "已撤销";
        const location = machine ? row.warehouseName : [...new Set(row.items.map(item => item.warehouseName))].join("、");
        return <tr key={row.id}>
          <td><button className="trade-open" onClick={() => update({ recordId: machine ? row.recordId : row.id })}>
            <strong>{machine ? row.product : row.recordNo}</strong><small>{machine ? row.sn : row.saleOrderNo}</small>
            <small className="sale-mobile-meta">{row.saleChannel} · {row.saleDate}</small>
          </button></td>
          <td className="sale-record-meta">{row.saleChannel}<small>{location}</small></td>
          <td className="sale-record-date">{machine ? row.recordNo : row.saleDate}<small>{machine ? row.saleDate : `${row.quantity} 台 · 换货 ${row.exchangeQuantity} 台`}</small></td>
          <td><strong>{exchange ? "换货交付" : money(line.amount)}</strong><small className="sale-mobile-meta">{statusLabel}</small></td>
          <td className="sale-record-finance">{exchange ? "—" : money(line.cost)}<small>{exchange ? "—" : money(line.profit)}</small></td>
          <td><span>{statusLabel}</span><ChevronRight size={15} aria-hidden /></td>
        </tr>;
      })}</tbody>
    </table>
    {loading && <div className="work-empty" role="status">正在读取销售记录…</div>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button><button onClick={reset}>重置</button></div>}
    {data && !rows.length && <TradeEmpty reset={reset} />}
    {data && <>
      <p className="work-count">{count} · 撤销与换货交付不计入销售额，售后退款另计</p>
      {!!data.total && <nav className="stock-pages" aria-label="销售记录分页">
        <Choice label="每页条数" options={[20, 50, 100].map(size => `每页 ${size} 条`)} value={`每页 ${data.pageSize} 条`}
          onChange={value => update({ pageSize: value.split(" ")[1] })} />
        <button className="icon-button" aria-label="上一页" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })}><ChevronLeft size={16} /></button>
        <span>{data.page} / {data.totalPages}</span>
        <button className="icon-button" aria-label="下一页" disabled={data.page >= data.totalPages} onClick={() => update({ page: String(data.page + 1) })}><ChevronRight size={16} /></button>
      </nav>}
    </>}
    {selected && <SaleDetail key={selected} id={selected} close={() => update({ recordId: "" })} />}
    {report && <ActionDialog title={report === "导出" ? "核对导出范围" : `按${report}统计`} onClose={() => { if (!exporting) setReport(undefined); }}
      footer={<>
        <button className="desk-secondary" disabled={exporting} onClick={() => setReport(undefined)}>返回记录</button>
        {report === "导出" && <button className="button button-primary work-action" disabled={!rows.length || exporting} onClick={download}>{exporting ? "正在导出…" : "下载 CSV"}</button>}
      </>}>
      {report === "导出" ? <>
        <p className="trade-scope">{machines ? "机器明细" : "销售订单"} · {count} · CSV</p>
        <p className="desk-note">{[from || "最早", "至", to || "最近", channel || "全部渠道", warehouseName || "全部仓库", status ? (status === "completed" ? "有效销售" : "已撤销") : "全部状态", search].filter(Boolean).join("　")}</p>
        <p className="desk-note">导出全部匹配记录，包含成交金额、成本和毛利。</p>
        {exportError && <p className="sale-warning" role="alert">{exportError}</p>}
      </> : <>
        <p className="desk-note">有效台数、成交金额与毛利 · 选择一项查看对应记录</p>
        {groups?.map(group => <button key={group.name} className="trade-line trade-model" onClick={() => {
          update(report === "日期" ? { dateFrom: group.name, dateTo: group.name } : { channel: group.name });
          setReport(undefined);
        }}><span>{group.name}<small>{group.quantity} 台 · 成本 {money(group.cost)}</small></span>
          <span>{money(group.amount)}<small>毛利 {money(group.profit)}</small></span><ChevronRight size={15} /></button>)}
        {groups && !groups.length && <p className="desk-note">该范围暂无有效销售。</p>}
      </>}
    </ActionDialog>}
  </>;
}
