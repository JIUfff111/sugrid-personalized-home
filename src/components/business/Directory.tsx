import { useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { entryHref, purchaseOrders } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { inventoryTotal, warehouseOptions } from "../original-home/inventory-totals";
import { channels } from "./directory-data";
import { purchaseCatalog } from "./use-purchase-preview";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice, ReviewDialog } from "./WorkControls";

type DirectoryKey = "suppliers" | "warehouses" | "channels" | "sku";
type Profile = {
  name: string;
  fields: Record<string, string>;
  link?: { href: string; label: string };
  inactive?: boolean;
  main?: boolean;
  referenced?: boolean;
};

const catalog = [
  { name: "ThinkPad X1 Carbon", fields: { 产品类型: "笔记本电脑", 品牌: "联想", 年份: "2024", CPU: "Ultra 7", 内存: "16 GB、32 GB", 存储: "512 GB、1 TB", 屏幕: "14 英寸", 颜色: "黑色" }, referenced: true,
    link: { href: entryHref("purchase", { manualSkuId: "x1" }), label: "用于采购" } },
  { name: "EliteBook 840", fields: { 产品类型: "笔记本电脑", 品牌: "惠普", 年份: "2024", CPU: "i7", 内存: "16 GB", 存储: "512 GB", 屏幕: "14 英寸", 颜色: "银色" }, referenced: true,
    link: { href: entryHref("purchase", { manualSkuId: "elite" }), label: "用于采购" } },
];

const directories: Record<DirectoryKey, { title: string; identity: string; columns: string[]; rows: Profile[] }> = {
  suppliers: {
    title: "供应商", identity: "供应商名称", columns: ["联系人", "联系电话", "地址"],
    rows: purchaseOrders.map((order, i) => ({
      name: order.supplier, referenced: true,
      fields: { 联系人: ["赵然", "蒋云", "许敏"][i], 联系电话: ["138 **** 0726", "135 **** 8910", "139 **** 2168"][i], 地址: ["上海市 · 浦东新区", "苏州市 · 工业园区", "杭州市 · 滨江区"][i] },
      link: { label: order.number, href: entryHref("pending", { orderNumber: order.number }) },
    })),
  },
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
  sku: { title: "手工 SKU", identity: "型号", columns: ["品牌", "内存", "存储"], rows: catalog },
};

const skuFields = ["CPU", "内存", "GPU", "存储", "屏幕", "颜色"];

function OptionField({ label, initial }: { label: string; initial?: string }) {
  const [options, setOptions] = useState(initial?.split("、") ?? []);
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  function add() {
    if (text && !options.includes(text)) setOptions([...options, text]);
    setDraft("");
  }
  return <div className="sku-field">
    <label>{label}<input value={draft} onChange={event => setDraft(event.target.value)} placeholder="添加选项"
      onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} /></label>
    <button type="button" className="icon-button" aria-label={`添加${label}`} onClick={add}><Plus size={15} /></button>
    <input type="hidden" name={label} value={Array.from(new Set([...options, text])).filter(Boolean).join("、")} />
    {options.map(option => <button className="sku-option" type="button" key={option} aria-label={`移除${label} ${option}`}
      onClick={() => setOptions(options.filter(item => item !== option))}>{option}<X size={12} /></button>)}
  </div>;
}

function EditProfile({ entry, item, close }: { entry: DirectoryKey; item?: Profile; close: () => void }) {
  const { title, identity, columns } = directories[entry];
  const [method, setMethod] = useState("自定义型号");
  const [source, setSource] = useState(catalog[0].name);
  const base = item || (method === "沿用目录" ? catalog.find(sku => sku.name === source) : undefined);
  const fields: Record<string, string> = base?.fields || {};
  const sku = entry === "sku";
  const fixed = sku && !!base?.referenced;
  return <ReviewDialog title={`${item ? "编辑" : "新增"}${title}`} onClose={close} wide={sku}>
    {sku && !item && <div className="desk-actions sku-source">
      <Choice label="型号来源" options={["自定义型号", "沿用目录"]} value={method} onChange={setMethod} />
      {method === "沿用目录" && <Choice label="目录型号" options={catalog.map(s => s.name)} value={source} onChange={setSource} />}
    </div>}
    <div className="desk-fields" key={base?.name}>
      <label>{identity}<input name={identity} defaultValue={base?.name} readOnly={fixed || item?.main} placeholder={`填写${identity}`} /></label>
      {sku ? <>
        <label>产品类型<Choice label="产品类型" name="产品类型" options={["笔记本电脑", "手机", "平板电脑", "显卡"]}
          defaultValue={fields.产品类型 || "笔记本电脑"} disabled={fixed} /></label>
        {fixed && <input type="hidden" name="产品类型" value={fields.产品类型} />}
        <label>品牌<input name="品牌" defaultValue={fields.品牌} readOnly={fixed} /></label>
        <label>年份<input name="年份" inputMode="numeric" defaultValue={fields.年份} readOnly={fixed} /></label>
        {skuFields.map(label => <OptionField key={label} label={label} initial={fields[label]} />)}
      </> : <>
        {columns.filter(name => name !== "使用次数").map(name => <label key={name}>{name}
          <input name={name} readOnly={name === "仓库编码" && !!item} defaultValue={fields[name]} placeholder={name === "仓库编码" ? "留空自动生成" : `填写${name}`} />
        </label>)}
        {entry !== "warehouses" && <label>状态<Choice name="状态" label="状态" defaultValue={item?.inactive ? "已停用" : "已启用"} options={["已启用", "已停用"]} /></label>}
        <label className="desk-wide">备注<textarea name="备注" rows={2} defaultValue={fields.备注} placeholder="选填" /></label>
      </>}
    </div>
  </ReviewDialog>;
}

export function Directory({ entry }: { entry: DirectoryKey }) {
  const { title, identity, columns, rows: samples } = directories[entry];
  const library = purchaseCatalog.useSnapshot();
  const rows: Profile[] = entry === "sku" ? [...samples, ...Object.entries(library).filter(([key]) => key.startsWith("manual-"))
    .map(([manualSkuId, item]) => ({ name: item.model,
      fields: { 产品类型: item.type, 品牌: item.brand || "", 年份: item.year || "", 内存: item.attributes.内存 || "—",
        存储: item.attributes.硬盘 || item.attributes.容量 || "—" },
      link: { href: entryHref("purchase", { manualSkuId }), label: "用于采购" } }))] : samples;
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<{ action: "edit" | "inspect" | "confirm"; item?: Profile }>();
  const item = panel?.item;
  const close = () => setPanel(undefined);
  const status = (row: Profile) => row.inactive ? "已停用" : "已启用";
  const results = rows.filter(row => (filter === "全部" || status(row) === filter) &&
    [row.name, ...Object.values(row.fields), row.link?.label].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const toggle = entry === "warehouses" || entry === "sku";
  const verb = toggle ? (item?.inactive ? "启用" : "停用") : "删除";
  const blocked = item?.referenced && (entry === "warehouses" || entry === "suppliers");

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
      <p className="desk-note">{status(item)}{item.main && " · 默认总仓"}{item.referenced && entry === "sku" && " · 采购已引用"}</p>
      <dl className="desk-summary">{Object.entries(item.fields).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <div className="desk-actions">
        {item.link && <IntentLink className="desk-secondary" href={item.link.href}>{item.link.label}<ChevronRight size={15} /></IntentLink>}
        {entry === "suppliers" && <IntentLink className="desk-secondary" href={entryHref("purchase", { supplier: item.name })}>新增采购单</IntentLink>}
      </div>
    </ActionDialog>}
    {panel?.action === "confirm" && item && <ActionDialog title={`${verb}${title}`} onClose={close}
      footer={<button className="desk-secondary" onClick={() => setPanel({ action: "inspect", item })}>返回详情</button>}>
      <p className="desk-lead">{item.name}</p>
      <p className="desk-note">{blocked ? (entry === "warehouses" ? "仓库仍有在库设备，暂时无法停用。" : "供应商仍有关联采购单，暂时无法删除。")
        : `${verb}操作预览 · 历史记录将保留。`}</p>
    </ActionDialog>}
  </>;
}
