import { useState } from "react";
import { Plus, X } from "lucide-react";
import { productBrand, productName } from "@/lib/product";
import type { PurchaseCatalog } from "@/modules/catalog/read";
import type { CatalogRecord } from "@/modules/catalog/management";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { Choice } from "./WorkControls";
import { ListSearch } from "./ListTools";

type Supplier = Extract<CatalogRecord, { kind: "supplier" }>;
type Model = Extract<CatalogRecord, { kind: "manual" }>;
type Builtin = PurchaseCatalog["models"][number];

export const modelOptions = [
  ["cpuOptions", "CPU"], ["ramOptions", "内存"], ["gpuOptions", "GPU"],
  ["storageOptions", "存储"], ["screenOptions", "屏幕"], ["colorOptions", "颜色"],
] as const;

export function SupplierFields({ item }: { item?: Supplier }) {
  return <div className="desk-fields">
    <label className="desk-wide">供应商名称<input required name="name" maxLength={160} defaultValue={item?.name} /></label>
    <label>联系人<input name="contact" maxLength={80} defaultValue={item?.contact} /></label>
    <label>联系电话<input name="phone" inputMode="tel" maxLength={60} defaultValue={item?.phone} /></label>
    <label className="desk-wide">地址<input name="address" maxLength={500} defaultValue={item?.address} /></label>
    <label className="desk-wide">备注<textarea name="remark" rows={3} maxLength={2000} defaultValue={item?.remark} /></label>
  </div>;
}

function OptionField({ label, name, initial }: { label: string; name: string; initial?: string[] }) {
  const [options, setOptions] = useState(initial ?? []);
  const [draft, setDraft] = useState("");
  function add() {
    const value = draft.trim();
    if (value && !options.some(option => option.toLowerCase() === value.toLowerCase())) setOptions([...options, value]);
    setDraft("");
  }
  return <div className="sku-field catalog-options">
    <label>{label}<input value={draft} name={name} maxLength={160} onChange={event => setDraft(event.target.value)}
      placeholder="输入选项，按回车添加" onKeyDown={event => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          add();
        }
      }} /></label>
    <button type="button" disabled={!draft.trim()} className="icon-button" aria-label={`添加${label}`} onClick={add}><Plus size={15} /></button>
    <div>{options.map((option, index) => <span key={`${option}:${index}`}>
      <input type="hidden" name={name} value={option} />
      <button className="sku-option" type="button" aria-label={`移除${label} ${option}`}
        onClick={() => setOptions(options.filter((_, i) => i !== index))}>{option}<X size={12} /></button>
    </span>)}</div>
  </div>;
}

function BuiltinPicker({ choose }: { choose: (model: Builtin) => void }) {
  const { data, loading, error, retry } = useWorkspaceData<PurchaseCatalog>("/api/purchase-catalog");
  const [search, setSearch] = useState("");
  const terms = search.toLowerCase().trim().split(/\s+/);
  const matches = data?.models.filter(model => {
    const text = `${model.productType} ${model.brand} ${model.model} ${model.year || ""}`.toLowerCase();
    return model.source === "builtin" && terms.every(term => text.includes(term));
  });
  return <div className="catalog-picker" onKeyDown={event => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (matches?.length === 1) choose(matches[0]);
    }
  }}>
    <ListSearch value={search} change={setSearch} placeholder="搜索内置品牌、型号或年份" />
    {loading && <p className="desk-note" role="status">正在读取内置型号…</p>}
    {error && <p className="stock-warning" role="alert">{error}<button type="button" onClick={retry}>重新读取</button></p>}
    {matches?.length === 0 && <p className="desk-note" role="status">没有匹配的内置型号</p>}
    <div>{matches?.map(model => <button type="button" key={model.id} onClick={() => choose(model)}>
      <span>{productName(model)}</span><small>{model.productType}</small>
    </button>)}</div>
  </div>;
}

export function ModelFields({ item }: { item?: Model }) {
  const [source, setSource] = useState<Builtin>();
  const [picking, setPicking] = useState(false);
  const preset = item ?? source;
  const locked = item?.referenced;
  return <>
    {!item && <div className="catalog-source">
      <button type="button" className="desk-secondary" aria-expanded={picking} onClick={() => setPicking(!picking)}>
        {picking ? "收起目录" : "沿用内置型号"}
      </button>
      {source && <button type="button" className="work-tool" onClick={() => setSource(undefined)}>改为自定义型号</button>}
      {picking && <BuiltinPicker choose={model => { setSource(model); setPicking(false); }} />}
    </div>}
    {locked && <p className="desk-note catalog-locked">已有采购或库存记录，仅可调整规格选项。</p>}
    <div className="desk-fields" key={preset?.id}>
      <label>产品类型<Choice label="产品类型" name="productType" options={["笔记本电脑", "平板电脑", "手机", "显卡"]}
        defaultValue={preset?.productType ?? "笔记本电脑"} disabled={locked} /></label>
      <label>品牌<input name={locked ? undefined : "brand"} required maxLength={80}
        defaultValue={preset && productBrand(preset.brand, preset.model)} readOnly={locked} /></label>
      <label>型号<input name="model" required maxLength={160} defaultValue={preset?.model} readOnly={locked} /></label>
      <label>年份<input name="year" inputMode="numeric" maxLength={4} placeholder="选填" defaultValue={preset?.year ?? ""} readOnly={locked} /></label>
      {modelOptions.map(([key, label]) => <OptionField key={key} name={key} label={label} initial={preset?.[key]} />)}
    </div>
  </>;
}
