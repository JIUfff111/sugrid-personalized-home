import { useState } from "react";
import { ChevronRight, FileDown, RotateCcw, X } from "lucide-react";
import { downloadCsv } from "@/lib/workspace-api";
import type { MovementList } from "@/modules/inventory/movements";
import { entryHref, type EntryKey } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { useWarehouses, useWorkspaceData } from "../original-home/use-workspace-data";
import { useWorkPages } from "../original-home/WorkPages";
import { detailAddress, type WorkPage } from "../original-home/work-pages";
import { beijingDate, validDate } from "./business-time";
import { CopyValue, DeviceNumbers } from "./CopyValue";
import { DateField } from "./DateField";
import { IdChoice, RequestState } from "./InventoryRequest";
import { scanLines, scanTokens } from "./inventory-view";
import { ListPages, ListSearch, updateInventoryFilters } from "./ListTools";
import { ActionDialog } from "./WorkControls";

type Movement = MovementList["items"][number];
const endpoint = "/api/inventory/movements";

function reference(row: Movement, pages: WorkPage[], canOpen: (key: EntryKey) => boolean) {
  const id = row.referenceId;
  if (!row.referenceNo || !id) return;
  switch (row.referenceType) {
    case "purchase_order": return canOpen("orders") && detailAddress(pages, "orders", id);
    case "sales_record": return canOpen("records") && entryHref("records", { recordId: id });
    case "after_sale": return canOpen("service") && entryHref("service", { recordId: id });
    case "return_order": return canOpen("returns") && entryHref("returns", { recordId: id });
    case "rental": return canOpen("rental") && entryHref("rental", { rentalId: id, view: "machines" });
    case "transfer": return canOpen("transfer") && entryHref("transfer", { transferId: id });
  }
}

function dateError(from: string, to: string) {
  if ((from && !validDate(from)) || (to && !validDate(to))) return "请填写有效的流转日期，例如 2026-12-01";
  return from && to && from > to ? "开始日期应早于或等于结束日期" : "";
}

function Lookup({ label, all, items = [], value, change }: {
  label: string; all: string; items?: { id: string; name: string }[]; value: string; change: (key: string) => void;
}) {
  const choices = [{ id: "", name: all }, ...items];
  if (value && !items.some(item => item.id === value)) choices.push({ id: value, name: "原条件暂无匹配" });
  return <IdChoice label={label} items={choices} value={value} select={change} />;
}

function ExportMovements({ report, query, close }: { report: MovementList; query: URLSearchParams; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const warehouse = useWarehouses().find(site => site.id === query.get("warehouseId"));
  const kind = report.types.find(item => item.id === query.get("movementType"));
  const actor = report.actors.find(item => item.id === query.get("actorId"));
  const search = query.get("search") || query.getAll("sn").join("、");
  async function download() {
    if (busy) return;
    setBusy(true);
    try {
      await downloadCsv(`${endpoint}?${query}&format=csv&expectedTotal=${report.total}`, `设备流转-${beijingDate()}.csv`);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "导出失败，请重试");
    } finally {
      setBusy(false);
    }
  }
  return <ActionDialog title="核对 CSV 导出范围" onClose={() => !busy && close()} footer={<>
    {error && <p role="alert" className="svc-error">{error}</p>}
    <button type="button" className="desk-secondary" disabled={busy} onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={busy} onClick={download}>{busy ? "正在导出…" : "下载 CSV"}</button>
  </>}>
    <div className="desk-caption"><strong>{report.total} 条流转记录</strong><small>共涉及 {report.machines} 台设备</small></div>
    <dl className="desk-summary">
      <div><dt>涉及仓</dt><dd>{warehouse?.name || "全部仓库"}</dd></div>
      <div><dt>设备或凭据</dt><dd>{query.has("inventoryId") ? report.items[0]?.sn : search || "全部匹配"}</dd></div>
      <div><dt>流转类型</dt><dd>{kind?.name || "全部流转类型"}</dd></div>
      <div><dt>经办人</dt><dd>{actor?.name || query.get("actor") || "全部经办人"}</dd></div>
      <div className="desk-wide"><dt>发生日期</dt><dd>{query.get("dateFrom") || "不限起始"} 至 {query.get("dateTo") || "不限结束"}</dd></div>
    </dl>
    <p className="desk-note">包含全部分页，每次流转一行，含关联凭据和备注。</p>
  </ActionDialog>;
}

export function InventoryMovements() {
  const { params } = usePageRoute();
  const { state } = useWorkPages();
  const { canOpen } = useSession();
  const [exporting, setExporting] = useState(false);
  const [overflow, setOverflow] = useState("");
  const selected = params.get("machineId") || params.get("inventoryId");
  const serials = scanTokens(params.getAll("sn").join("\n"));
  const search = params.get("search") || "";
  const movementType = params.get("movementType") || "";
  const actorId = params.get("actorId") || "";
  const from = params.get("dateFrom") || "";
  const to = params.get("dateTo") || "";
  const issue = dateError(from, to);
  const query = new URLSearchParams();
  for (const key of ["search", "movementType", "actor", "actorId", "dateFrom", "dateTo", "warehouseId", "page", "pageSize"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  if (selected) query.set("inventoryId", selected);
  if (serials.length) query.set("searchMode", "exact");
  for (const serial of serials) query.append("sn", serial);
  const { data, error, retry } = useWorkspaceData<MovementList>(issue ? null : `${endpoint}?${query}`);
  function find(value: string) {
    const tokens = scanLines(value);
    if (tokens.length > 100) return setOverflow(value);
    setOverflow("");
    updateInventoryFilters(tokens.length > 1 ? { search: "", sn: [...new Set(tokens)] } : { search: value, sn: [] });
  }
  function reset() {
    setOverflow("");
    updateInventoryFilters({ search: "", sn: [], machineId: "", actor: "", actorId: "", dateFrom: "", dateTo: "", movementType: "" });
  }
  return <>
    <div className="work-toolbar movement-tools">
      <ListSearch value={overflow || (serials.length ? serials.join(", ") : search)} placeholder="搜索设备编号、型号、SN 或单号" pasteBatch={find} change={find} />
      <Lookup label="流转类型" all="全部流转类型" value={movementType} items={data?.types} change={value => updateInventoryFilters({ movementType: value })} />
      <Lookup label="经办人" all="全部经办人" value={actorId} items={data?.actors} change={value => updateInventoryFilters({ actorId: value, actor: "" })} />
      <button type="button" className="work-tool" disabled={!data?.total || !!overflow} onClick={() => setExporting(true)}><FileDown size={16} />导出 CSV</button>
    </div>
    <div className="movement-range desk-fields">
      <DateField label="流转开始日期" value={from} onChange={dateFrom => updateInventoryFilters({ dateFrom })} />
      <span>至</span>
      <DateField label="流转结束日期" value={to} onChange={dateTo => updateInventoryFilters({ dateTo })} />
      <button type="button" className="work-tool" onClick={reset}><RotateCcw size={14} />重置</button>
      {selected && <button type="button" className="work-tool" onClick={() => updateInventoryFilters({ machineId: "" })}>仅看 {data?.items[0]?.sn || "当前设备"}<X size={14} /></button>}
      {params.get("actor") && <button type="button" className="work-tool" onClick={() => updateInventoryFilters({ actor: "" })}>{params.get("actor")}<X size={14} /></button>}
      {data && <span className="desk-note" role="status">{data.total} 条流转 · {data.machines} 台设备</span>}
    </div>
    {overflow && <p role="alert" className="stock-warning">一次最多 100 条，当前仍显示上一次查询结果。</p>}
    {issue ? <p className="work-empty" role="alert">{issue}</p> : !data ? <RequestState error={error} retry={retry} /> : !data.total ? <div className="work-empty" role="status">
      暂无匹配的流转记录<button type="button" onClick={reset}>清空筛选</button>
    </div> : <>
      <table className="work-table movement-table">
        <thead><tr><th scope="col">设备 / SN</th><th scope="col">流转类型 / 凭据</th>
          <th scope="col" className="movement-path">涉及仓 / 去向</th><th scope="col" className="movement-actor">经办人</th>
          <th scope="col" className="movement-time">发生时间</th><th scope="col" className="movement-open"><span className="sr-only">设备履历</span></th>
        </tr></thead>
        <tbody>{data.items.map(row => {
          const href = reference(row, state.pages, canOpen);
          const title = row.model || "历史设备";
          return <tr key={row.id}>
            <td>{row.accessible ? <IntentLink className="desk-item" scroll={false} href={detailAddress(state.pages, "inventory", row.inventoryId)}>
              {title}<span className="sr-only">查看设备履历</span></IntentLink> : title}
              <small><DeviceNumbers sn={row.sn} code={row.code} /></small>
              <small className="movement-compact">{row.location}</small></td>
            <td>{row.action}
              {row.referenceNo && <small>{href && <IntentLink className="profile-link" href={href}>{row.referenceNo}</IntentLink>}
                <CopyValue label="关联单号" value={row.referenceNo} iconOnly={!!href} /></small>}
              {row.note && <small className="movement-note">{row.note}</small>}
              <small className="movement-compact">{row.time} · {row.actor}</small></td>
            <td className="movement-path">{row.location || "—"}</td><td className="movement-actor">{row.actor || "—"}</td>
            <td className="movement-time">{row.time.slice(0, 10)}<small>{row.time.slice(11)}</small></td>
            <td className="movement-open">{!!row.accessible && <ChevronRight size={15} aria-hidden />}</td>
          </tr>;
        })}</tbody>
      </table>
      <ListPages data={data} turn={value => updateInventoryFilters({ page: String(value) })} />
    </>}
    {exporting && data && <ExportMovements report={data} query={query} close={() => setExporting(false)} />}
  </>;
}
