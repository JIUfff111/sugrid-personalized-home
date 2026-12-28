import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { inventoryTotal, warehouseOptions } from "../original-home/inventory-totals";
import { channels } from "./directory-data";
import { CatalogDirectory } from "./CatalogDirectory";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice, ReviewDialog } from "./WorkControls";

type PreviewKey = "warehouses" | "channels";
type Profile = {
  name: string;
  fields: Record<string, string>;
  link?: { href: string; label: string };
  inactive?: boolean;
  main?: boolean;
  referenced?: boolean;
};

const directories: Record<PreviewKey, { title: string; identity: string; columns: string[]; rows: Profile[] }> = {
  warehouses: {
    title: "仓库", identity: "仓库名称", columns: ["仓库编码", "地址"],
    rows: warehouseOptions.map((name, i) => ({
      name, main: i === 0, referenced: true,
      fields: { 仓库编码: ["SH-01", "SZ-02", "HZ-03"][i], 地址: ["上海市 · 闵行区", "苏州市 · 吴中区", "杭州市 · 余杭区"][i] },
      link: { label: `在库 ${inventoryTotal(name)} 台（演示）`, href: entryHref("history", { warehouseId: name }) },
    })),
  },
  channels: {
    title: "销售渠道", identity: "渠道名称", columns: ["渠道类型", "联系信息", "使用次数"],
    rows: [...channels.map((name, i) => ({
      name, fields: { 渠道类型: ["线下渠道", "大客户", "电商平台"][i], 联系信息: ["松诚体验店", "企业业务部", "松诚数码旗舰店"][i], 使用次数: ["68", "24", "76"][i] },
      link: { label: "销售出库", href: entryHref("sale", { channel: name }) },
    })), { name: "线下展销", fields: { 渠道类型: "临时渠道", 联系信息: "展会业务组", 使用次数: "12" }, inactive: true }],
  },
};

function EditProfile({ entry, item, close }: { entry: PreviewKey; item?: Profile; close: () => void }) {
  const { title, identity, columns } = directories[entry];
  const fields = item?.fields || {};
  return <ReviewDialog title={`${item ? "编辑" : "新增"}${title}`} onClose={close}>
    <div className="desk-fields">
      <label>{identity}<input name={identity} defaultValue={item?.name} readOnly={item?.main} placeholder={`填写${identity}`} /></label>
      {columns.filter(name => name !== "使用次数").map(name => <label key={name}>{name}
        <input name={name} readOnly={name === "仓库编码" && !!item} defaultValue={fields[name]} placeholder={name === "仓库编码" ? "留空自动生成" : `填写${name}`} />
      </label>)}
      {entry !== "warehouses" && <label>状态<Choice name="状态" label="状态" defaultValue={item?.inactive ? "已停用" : "已启用"} options={["已启用", "已停用"]} /></label>}
      <label className="desk-wide">备注<textarea name="备注" rows={2} defaultValue={fields.备注} placeholder="选填" /></label>
    </div>
  </ReviewDialog>;
}

export function Directory({ entry }: { entry: PreviewKey | "suppliers" | "sku" }) {
  if (entry === "suppliers" || entry === "sku") return <CatalogDirectory entry={entry} />;
  return <PreviewDirectory entry={entry} />;
}

function PreviewDirectory({ entry }: { entry: PreviewKey }) {
  const { title, identity, columns, rows } = directories[entry];
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<{ action: "edit" | "inspect" | "confirm"; item?: Profile }>();
  const item = panel?.item;
  const close = () => setPanel(undefined);
  const status = (row: Profile) => row.inactive ? "已停用" : "已启用";
  const results = rows.filter(row => (filter === "全部" || status(row) === filter) &&
    [row.name, ...Object.values(row.fields), row.link?.label].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const toggle = entry === "warehouses";
  const verb = toggle ? (item?.inactive ? "启用" : "停用") : "删除";
  const blocked = item?.referenced && entry === "warehouses";

  return <>
    <div className="work-toolbar">
      <div className="work-tabs" role="group" aria-label="启用状态">
        {["全部", "已启用", "已停用"].map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}
      </div>
      <ListSearch value={search} change={setSearch} placeholder={`搜索${identity}或${columns[0]}`} />
      <button className="button button-primary work-action" onClick={() => setPanel({ action: "edit" })}><Plus size={16} />新增{title}</button>
    </div>
    <table className="work-table directory-table">
      <thead><tr><th>{identity}</th>{columns.map(name => <th key={name}>{name}</th>)}<th>状态</th><th>操作</th></tr></thead>
      <tbody>{results.map(row => <tr key={row.link?.href || row.name}>
        <td><button className="desk-item" onClick={() => setPanel({ action: "inspect", item: row })}>
          {row.name}{row.main && <small>默认总仓</small>}<small className="narrow-value">{row.fields[columns[0]]}</small>
        </button></td>
        {columns.map(name => <td key={name}>{row.fields[name]}</td>)}
        <td><span className="activity-dot" data-inactive={row.inactive}>{status(row)}</span></td>
        <td><button className="work-tool" onClick={() => setPanel({ action: "inspect", item: row })}>详情<ChevronRight size={15} /></button></td>
      </tr>)}</tbody>
    </table>
    {!results.length ? <div className="work-empty" role="status">没有符合条件的{title}
      <button onClick={() => { setSearch(""); setFilter("全部"); }}>清空筛选</button></div>
      : <p className="work-count">共 {results.length} 条记录</p>}
    {panel?.action === "edit" && <EditProfile entry={entry} item={item} close={close} />}
    {panel?.action === "inspect" && item && <ActionDialog title={item.name} onClose={close} footer={<>
      {!item.main && <button className="desk-secondary" onClick={() => setPanel({ action: "confirm", item })}>{verb}</button>}
      <button className="button button-primary work-action" onClick={() => setPanel({ action: "edit", item })}>编辑{title}</button>
    </>}>
      <p className="desk-note">{status(item)}{item.main && " · 默认总仓"}</p>
      <dl className="desk-summary">{Object.entries(item.fields).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <div className="desk-actions">
        {item.link && <IntentLink className="desk-secondary" href={item.link.href}>{item.link.label}<ChevronRight size={15} /></IntentLink>}
      </div>
    </ActionDialog>}
    {panel?.action === "confirm" && item && <ActionDialog title={`${verb}${title}`} onClose={close}
      footer={<button className="desk-secondary" onClick={() => setPanel({ action: "inspect", item })}>返回详情</button>}>
      <p className="desk-lead">{item.name}</p>
      <p className="desk-note">{blocked ? "仓库仍有在库设备，暂时无法停用。"
        : `${verb}操作预览 · 历史记录将保留。`}</p>
    </ActionDialog>}
  </>;
}
