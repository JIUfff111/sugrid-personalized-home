import { useState } from "react";
import { Download, Plus, ScanSearch, SlidersHorizontal, Upload } from "lucide-react";
import type { Resource, Row } from "@/modules/data-management/resources";
import { usePageRoute } from "../original-home/page-route";
import { useWorkPages } from "../original-home/WorkPages";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { DateField } from "./DateField";
import { IdChoice, RequestState } from "./InventoryRequest";
import { ListPages, ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { ImportDialog } from "./data/ImportDialog";
import { RecordDialog } from "./data/RecordDialog";
import { ExportDialog, SerialDialog } from "./data/Tools";
import { display, endpoint, fieldName, type Catalog } from "./data/fields";
import "./data/management.css";

type Page = { items: Row[]; page: number; totalPages: number; total: number; states: string[]; status?: string };
type Action = { kind: "view"; id: string } | { kind: "new" | "import" | "export" | "serial" | "filter" };

function Filters({ catalog, resource, data, params, apply, cancel }: {
  catalog: Catalog; resource: Resource; data: Page; params: URLSearchParams; apply: (filters: Record<string, string>) => void; cancel: () => void;
}) {
  const [draft, setDraft] = useState(Object.fromEntries(params));
  const { status } = data;
  const from = draft.dateFrom || "";
  const to = draft.dateTo || "";
  const reversed = !!from && !!to && from > to;
  const states = data.states.map(id => ({ id, name: display(status!, id, catalog, resource) }));
  if (status && draft[status] && !states.some(state => state.id === draft[status])) states.push({ id: draft[status], name: display(status, draft[status], catalog, resource) });
  function set(key: string, value: string) { setDraft(previous => ({ ...previous, [key]: value })); }
  return <ActionDialog title={`筛选${resource.label}`} onClose={cancel} footer={<>
    {reversed && <span className="stock-warning" role="alert">结束日期须晚于或等于开始日期</span>}
    <button className="desk-secondary" onClick={() => setDraft({})}>重置</button>
    <button className="button button-primary work-action" disabled={reversed} onClick={() => apply(draft)}>应用筛选</button>
  </>}>
    <div className="desk-fields">
      {status && <label>{fieldName(status)}<IdChoice label={fieldName(status)} value={draft[status] ?? ""} items={[{ id: "", name: "全部状态" }, ...states]}
        select={value => set(status, value)} /></label>}
      {resource.fields.includes("warehouseId") && <label>仓库<IdChoice label="仓库" value={draft.warehouseId ?? ""}
        items={[{ id: "", name: "全部仓库" }, ...catalog.warehouses]} select={value => set("warehouseId", value)} /></label>}
      <label>{fieldName(resource.dateField)}从<DateField label="开始日期" value={from} onChange={value => set("dateFrom", value)} /></label>
      <label>至<DateField label="结束日期" value={to} onChange={value => set("dateTo", value)} /></label>
      {(resource.fields.includes("deleted") || resource.key === "users") && <label className="desk-wide data-include">
        <input type="checkbox" checked={draft.includeDeleted === "1"} onChange={event => set("includeDeleted", event.target.checked ? "1" : "")} />包含已删除记录
      </label>}
    </div>
  </ActionDialog>;
}

export function DataManager() {
  const catalog = useWorkspaceData<Catalog>(endpoint + "resources");
  const { page, params } = usePageRoute();
  const { change } = useWorkPages();
  const [action, setAction] = useState<Action>();
  const key = params.get("resource") || "inventory";
  const resource = catalog.data?.resources.find(row => row.key === key);
  const filters = new URLSearchParams();
  for (const name of ["dateFrom", "dateTo", "status", "stockStatus", "isActive", "isInbounded", "warehouseId", "includeDeleted"]) {
    const value = params.get(name);
    if (value) filters.set(name, value);
  }
  const query = new URLSearchParams(filters);
  const search = params.get("search") ?? "";
  if (search) query.set("search", search);
  query.set("page", params.get("page") || "1");
  const list = useWorkspaceData<Page>(resource ? `${endpoint}${resource.key}?${query}` : null);
  function update(next: Record<string, string>) {
    const url = new URL(window.location.href);
    url.search = "";
    for (const [name, value] of Object.entries(next)) if (value) url.searchParams.set(name, value);
    window.history.replaceState(null, "", url);
  }
  function select(value: string) { update({ resource: value }); }
  function close(refresh = false) {
    change(page.id, false);
    setAction(undefined);
    if (refresh) { catalog.retry(); list.retry(); }
  }
  if (!catalog.data) return <RequestState error={catalog.error} retry={catalog.retry} />;
  if (!resource) return <RequestState error="找不到该数据资源" retry={() => select("inventory")} />;
  const directory = catalog.data;
  const { resources } = directory;
  const data = list.data;
  const groups = [...new Set(resources.map(item => item.group))];
  const format = (row: Row, name: string) => display(name, row[name], directory, resource);
  const criteria = { resource: key, search, ...Object.fromEntries(filters) };
  return <>
    <div className="work-toolbar settings-bar data-heading">
      <h2>系统数据管理</h2>
      <div className="desk-actions">
        <button className="work-tool" onClick={() => setAction({ kind: "serial" })}><ScanSearch size={16} />SN 排查</button>
        <button className="desk-secondary" onClick={() => setAction({ kind: "import" })}><Upload size={16} />导入</button>
        <button className="desk-secondary" disabled={!data} onClick={() => setAction({ kind: "export" })}><Download size={16} />导出</button>
      </div>
    </div>
    <div className="settings-resources data-manager">
      <nav className="settings-sources" aria-label="数据资源">
        {groups.map(group => <section key={group}>
          <h3>{group}</h3>
          {resources.filter(item => item.group === group).map(item => <button key={item.key} aria-pressed={item.key === key}
            onClick={() => select(item.key)}>{item.label}</button>)}
        </section>)}
      </nav>
      <div className="data-sheet">
        <div className="work-toolbar data-tools">
          <strong>{resource.label}</strong>
          <div className="data-picker"><IdChoice label="选择数据资源" value={key} select={select} items={resources.map(item => ({ id: item.key, name: item.label }))} /></div>
          <ListSearch value={search} change={value => update({ ...criteria, search: value })} placeholder={`搜索${resource.label}`} clearLabel="清空搜索" />
          <button className="work-tool" disabled={!data} onClick={() => setAction({ kind: "filter" })}><SlidersHorizontal size={15} />筛选{filters.size ? ` (${filters.size})` : ""}</button>
          {resource.creatable && <button className="button button-primary work-action" onClick={() => setAction({ kind: "new" })}><Plus size={16} />新增</button>}
        </div>
        {!!filters.size && <div className="data-filters">
          {[...filters].map(([name, value]) => <span key={name}>{name === "includeDeleted" ? "包含已删除" :
            `${name === "dateFrom" ? "从" : name === "dateTo" ? "至" : fieldName(name)} ${display(name, value, directory, resource)}`}</span>)}
          <button className="work-tool" onClick={() => update({ resource: key, search })}>清除筛选</button>
        </div>}
        {!data ? <RequestState error={list.error} retry={list.retry} /> : <>
          <table className="work-table settings-data-table" aria-label={resource.label}>
            <thead><tr>{resource.columns.map(name => <th key={name}>{fieldName(name)}</th>)}<th>操作</th></tr></thead>
            <tbody>{data.items.map(row => <tr key={row.id}>
              {resource.columns.map((name, index) => <td key={name}>
                {format(row, name)}{!index && <>
                  {!!row.deleted && <small className="stock-warning">已删除</small>}
                  <small className="narrow-value">{resource.columns.slice(1).map(col => format(row, col)).join(" · ")}</small>
                </>}
              </td>)}
              <td><button className="work-tool" onClick={() => setAction({ kind: "view", id: String(row.id) })}>详情</button></td>
            </tr>)}</tbody>
          </table>
          {!data.total && <p className="work-empty" role="status">{search || filters.size ? <>没有匹配记录<button onClick={() => select(key)}>清空条件</button></> : `暂无${resource.label}记录`}</p>}
          <ListPages data={data} turn={value => update({ ...criteria, page: String(value) })} />
        </>}
      </div>
    </div>
    {action?.kind === "filter" && data && <Filters catalog={directory} resource={resource} data={data} params={filters} cancel={close}
      apply={draft => { close(); update({ resource: key, search, ...draft }); }} />}
    {action?.kind === "serial" && <SerialDialog catalog={directory} close={close} />}
    {action?.kind === "export" && data && <ExportDialog resource={resource} params={query} total={data.total} close={close} />}
    {action?.kind === "import" && <ImportDialog resource={resource} resources={resources} close={close} />}
    {(action?.kind === "new" || action?.kind === "view") && <RecordDialog catalog={directory} resource={resource} close={close}
      id={action.kind === "view" ? action.id : undefined} />}
  </>;
}
