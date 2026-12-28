import { useId, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { WarehouseRecord } from "@/modules/catalog/warehouses";
import type { SalesChannel, SalesChannels } from "@/modules/sales/types";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { channelsChanged, warehousesChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { useSession } from "../original-home/SessionProvider";
import { usePageRoute } from "../original-home/page-route";
import { usePageChanges } from "../original-home/WorkPages";
import { CatalogDirectory } from "./CatalogDirectory";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { useOperation } from "./use-operation";
import "./catalog-directory.css";

type DirectoryKey = "warehouses" | "channels";
type RecordItem = WarehouseRecord | SalesChannel;
type Panel = { action: "edit"; item?: RecordItem } | { action: "inspect" | "toggle" | "remove"; item: RecordItem };
const profiles = {
  warehouses: { title: "仓库", endpoint: "/api/warehouses/management", columns: ["仓库名称", "仓库编码", "地址", "备注"], search: "名称、仓库编码或地址" },
  channels: { title: "销售渠道", endpoint: "/api/sales-channels", columns: ["渠道名称", "渠道类型", "联系信息", "使用次数"], search: "渠道名称、类型或联系信息" },
};
const nameOf = (item: RecordItem) => "code" in item ? item.name : item.channelName;
const isDefault = (item?: RecordItem) => !!item && "code" in item && !!item.isDefault;
const columnsOf = (item: RecordItem) => "code" in item ? [item.code, item.address, item.remark] : [item.channelType, item.contactInfo, String(item.usageCount)];
const filters = [["", "全部"], ["active", "已启用"], ["inactive", "已停用"]];

export function Directory({ entry }: { entry: DirectoryKey | "suppliers" | "sku" }) {
  if (entry === "suppliers" || entry === "sku") return <CatalogDirectory entry={entry} />;
  return <BusinessDirectory entry={entry} />;
}

function Shortcut({ item }: { item: RecordItem }) {
  const { canOpen } = useSession();
  if (item.status !== "active") return null;
  if ("code" in item) return canOpen("inventory") && <IntentLink className="work-tool" href={entryHref("inventory", { warehouseId: item.id })}>在库清单</IntentLink>;
  return <IntentLink className="work-tool" href={entryHref("sale", { channelId: item.id, channel: item.channelName })}>销售出库</IntentLink>;
}

function RecordDialog({ entry, panel, open, saved }: {
  entry: DirectoryKey; panel: Panel; open: (panel?: Panel) => void; saved: (verb: string, result: RecordItem) => void;
}) {
  const { title, endpoint, columns } = profiles[entry];
  const formId = useId();
  const operation = useOperation<RecordItem>();
  const item = panel.item;
  const active = item?.status === "active";
  const verb = panel.action === "remove" ? "删除" : active ? "停用" : "启用";
  const close = () => { if (!operation.locked) open(); };
  const confirm = async (fields: object = {}) => {
    const version = item ? { id: item.id, expectedUpdatedAt: item.updatedAt } : {};
    const method = panel.action === "remove" ? "DELETE" : item ? "PATCH" : "POST";
    const status = entry === "warehouses" ? "disabled" : "inactive";
    const changes = panel.action === "toggle" ? { status: active ? status : "active" } : fields;
    const result = await operation.submit(endpoint, method, { ...version, ...changes });
    if (result) saved(panel.action === "edit" ? "保存" : verb, result);
  };
  const error = operation.error && <p className="sale-warning" role="alert">{operation.error}</p>;
  const submitLabel = operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : "";
  if (panel.action === "edit") {
    const warehouse = item && "code" in item ? item : undefined;
    const channel = item && "channelName" in item ? item : undefined;
    function submit(event: FormEvent<HTMLFormElement>) {
      event.preventDefault();
      void confirm(Object.fromEntries(new FormData(event.currentTarget)));
    }
    return <ActionDialog title={`${item ? "编辑" : "新增"}${title}`} onClose={close} footer={<>
      <button disabled={operation.locked} className="desk-secondary" onClick={close}>取消</button>
      <button disabled={operation.busy} type="submit" form={formId} className="button button-primary work-action">{submitLabel || `保存${title}`}</button>
    </>}>
      <form id={formId} autoComplete="off" onSubmit={submit} className="desk-fields">
        <label>{columns[0]}<input name={entry === "warehouses" ? "name" : "channelName"} defaultValue={item && nameOf(item)}
          readOnly={isDefault(item) || operation.locked} maxLength={80} placeholder={`填写${columns[0]}`} /></label>
        <label>{columns[1]}<input name={entry === "warehouses" ? "code" : "channelType"} defaultValue={warehouse?.code ?? channel?.channelType}
          readOnly={!!warehouse || operation.locked} placeholder={entry === "warehouses" ? "留空自动生成" : "如门店零售"} /></label>
        <label className="desk-wide">{columns[2]}<input name={entry === "warehouses" ? "address" : "contactInfo"} readOnly={operation.locked}
          defaultValue={warehouse?.address ?? channel?.contactInfo} placeholder="选填" /></label>
        <label className="desk-wide">备注<textarea name="remark" defaultValue={item?.remark} readOnly={operation.locked} rows={2} placeholder="选填" /></label>
      </form>{error}
    </ActionDialog>;
  }
  const row = panel.item;
  if (panel.action === "inspect") return <ActionDialog title={nameOf(row)} onClose={close} footer={<>
    {entry === "channels" && <button className="trade-delete" onClick={() => open({ action: "remove", item: row })}>删除</button>}
    {!isDefault(row) && <button className="desk-secondary" onClick={() => open({ action: "toggle", item: row })}>{verb}</button>}
    <button className="button button-primary work-action" onClick={() => open({ action: "edit", item: row })}>编辑{title}</button>
  </>}>
    <div className="desk-caption"><span>{active ? "已启用" : "已停用"}{isDefault(row) && " · 默认总仓"}</span><Shortcut item={row} /></div>
    <dl className="desk-summary">{columnsOf(row).map((value, i) => <div key={columns[i+1]}><dt>{columns[i+1]}</dt><dd>{value || "—"}</dd></div>)}
      {entry === "channels" && <div><dt>备注</dt><dd>{row.remark || "—"}</dd></div>}
    </dl>
  </ActionDialog>;
  return <ActionDialog title={`${verb}${title}`} onClose={close} footer={<>
    <button disabled={operation.locked} className="desk-secondary" onClick={() => open({ action: "inspect", item: row })}>返回详情</button>
    <button disabled={operation.busy} className="button button-primary work-action" onClick={() => confirm()}>{submitLabel || `确认${verb}`}</button>
  </>}>
    <p className="desk-lead">{nameOf(row)}</p>
    <p className="desk-note">{panel.action === "remove" ? "删除后将保留历史单据上的渠道名称。"
      : active ? `停用后，新单据将无法选择该${title}。` : `启用后，办理业务时可选择该${title}。`}</p>{error}
  </ActionDialog>;
}

function BusinessDirectory({ entry }: { entry: DirectoryKey }) {
  const { title, endpoint, columns, search: placeholder } = profiles[entry];
  const { params } = usePageRoute();
  const [panel, open] = useState<Panel>();
  const [notice, setNotice] = useState("");
  const search = params.get("search") || "";
  const status = params.get("status") || "";
  const page = params.get("page") || "";
  const query = { search, status, page };
  const { data, error, loading, retry } = useWorkspaceData<WarehouseRecord[] | SalesChannels>(entry === "warehouses" ? endpoint : `${endpoint}?${new URLSearchParams(query)}`);
  const list = Array.isArray(data) ? data.filter(row => (!status || (row.status === "active") === (status === "active"))
    && [row.name, row.code, row.address, row.remark].join(" ").toLowerCase().includes(search.trim().toLowerCase())) : data?.items;
  usePageChanges(!!panel && panel.action !== "inspect");
  function update(fields: Record<string, string>) {
    setNotice("");
    window.history.replaceState(null, "", entryHref(entry, { ...query, page: "", ...fields }));
  }
  function saved(verb: string, row: RecordItem) {
    setNotice(`已${verb}${title} · ${nameOf(row)}`);
    open(undefined);
    if (entry === "warehouses") warehousesChanged();
    else channelsChanged();
  }
  return <>
    <div className="work-toolbar catalog-toolbar">
      <div className="work-tabs" role="group" aria-label="启用状态">
        {filters.map(([value, label]) => <button key={label} aria-pressed={status === value} onClick={() => update({ status: value })}>{label}</button>)}
      </div>
      <ListSearch value={search} change={value => update({ search: value })} placeholder={placeholder} />
      <button className="button button-primary work-action" onClick={() => open({ action: "edit" })}><Plus size={16} />新增{title}</button>
    </div>
    {notice && <p className="catalog-notice" role="status">{notice}</p>}
    <table className="work-table directory-table catalog-list" aria-busy={loading}>
      <thead><tr>{columns.map(name => <th key={name}>{name}</th>)}<th>状态</th><th>操作</th></tr></thead>
      <tbody>{list?.map(row => {
        const inspect = () => open({ action: "inspect", item: row });
        return <tr key={row.id}>
          <td><button className="desk-item" onClick={inspect}>{nameOf(row)}{isDefault(row) && <small>默认总仓</small>}
            <small className="narrow-value">{"code" in row ? row.code : row.channelType}</small></button></td>
          {columnsOf(row).map((value, i) => <td key={columns[i+1]}>{value || "—"}</td>)}
          <td><span className="activity-dot" data-inactive={row.status !== "active"}>{row.status === "active" ? "已启用" : "已停用"}</span></td>
          <td><div className="catalog-links"><Shortcut item={row} /><button className="work-tool" onClick={inspect}>详情<ChevronRight size={15} /></button></div></td>
        </tr>;
      })}</tbody>
    </table>
    {loading && <div className="work-empty" role="status">正在读取{title}…</div>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {list && !list.length && <div className="work-empty" role="status">暂无符合条件的{title}
      {(search || status) && <button onClick={() => update({ search: "", status: "" })}>清空筛选</button>}</div>}
    {data && !Array.isArray(data) && data.total > data.pageSize && <nav className="stock-pages" aria-label="销售渠道分页">
      <span>共 {data.total} 条</span>
      <button className="icon-button" aria-label="上一页" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })}><ChevronLeft size={16} /></button>
      <span>{data.page} / {data.totalPages}</span>
      <button className="icon-button" aria-label="下一页" disabled={data.page >= data.totalPages} onClick={() => update({ page: String(data.page + 1) })}><ChevronRight size={16} /></button>
    </nav>}
    {panel && <RecordDialog key={panel.action} entry={entry} panel={panel} open={open} saved={saved} />}
  </>;
}
