import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import type { PurchaseCatalog } from "@/modules/catalog/read";
import { requestData } from "@/lib/workspace-api";
import { ActionDialog, Choice } from "./WorkControls";
import { productName } from "./PurchaseRecord";
import { blankProduct, parsePrice, requiredSpecs, specifications, type Product, type PurchaseLine } from "./purchase-model";
import { catalogProduct, optionKeys, pasteLines, productFor, type CatalogModel } from "./purchase-entry";

type CatalogFields = { models: CatalogModel[]; addModel: (model: CatalogModel) => void };

function createEntry<T>(body: object) {
  return requestData<T>("/api/purchase-catalog", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

export function NewSupplier({ close, choose }: {
  close: () => void; choose: (supplier: PurchaseCatalog["suppliers"][number]) => void;
}) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  async function create() {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      choose(await createEntry({ kind: "supplier", name: name.trim(), contact: contact.trim(), phone: phone.trim() }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "新增供应商失败，请重试");
      setSaving(false);
    }
  }
  return <ActionDialog title="新增供应商" onClose={() => { if (!saving) close(); }} footer={<>
    <button type="button" disabled={saving} className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!name.trim() || saving} onClick={create}>
      {saving ? "保存中…" : "新增并选用"}
    </button>
  </>}>
    <div className="desk-fields" inert={saving}>
      <label className="desk-wide">供应商名称<input maxLength={160} value={name} onChange={event => setName(event.target.value)} aria-required /></label>
      <label>联系人<input maxLength={80} value={contact} onChange={event => setContact(event.target.value)} placeholder="选填" /></label>
      <label>联系电话<input maxLength={60} value={phone} onChange={event => setPhone(event.target.value)} placeholder="选填" inputMode="tel" /></label>
    </div>
    {error && <p role="alert" className="stock-warning">{error}</p>}
  </ActionDialog>;
}

function ManualSku({ preset, close, choose }: { preset: Product; close: () => void; choose: (item: CatalogModel) => void }) {
  const [type, setType] = useState(preset.type);
  const [brand, setBrand] = useState(preset.brand || "");
  const [model, setModel] = useState(preset.model);
  const [year, setYear] = useState(preset.year || "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function create() {
    if (saving) return;
    if (!brand.trim() || !model.trim() || /^(19\d{2}|20\d{2}|2100)(年|款)?$/.test(model.trim())) return setError("请填写品牌和完整型号。");
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100)) return setError("年份应在 1900 至 2100 之间。");
    setSaving(true);
    try {
      const item = await createEntry<CatalogModel>({ kind: "manual", productType: type, brand: brand.trim(), model: model.trim(), year: year ? Number(year) : undefined });
      choose(item);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "建档失败，请重试");
      setSaving(false);
    }
  }
  return <ActionDialog title="新增手工 SKU" onClose={() => { if (!saving) close(); }} footer={<>
    <button type="button" className="desk-secondary" disabled={saving} onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={saving} onClick={create}>{saving ? "建档中…" : "建档并选用"}</button>
  </>}>
    <div className="desk-fields" inert={saving}>
      <label>产品类型<Choice label="新型号类型" options={Object.keys(specifications)} value={type} onChange={setType} /></label>
      <label>品牌<input maxLength={80} value={brand} onChange={event => setBrand(event.target.value)} /></label>
      <label>型号<input maxLength={160} value={model} onChange={event => setModel(event.target.value)} /></label>
      <label>年份<input inputMode="numeric" maxLength={4} placeholder="选填" value={year} onChange={event => setYear(event.target.value)} /></label>
    </div>
    {error && <p role="alert" className="stock-warning">{error}</p>}
    <p className="desk-note">建档后将保存到手工 SKU 库，配置可在采购单内填写。</p>
  </ActionDialog>;
}

function SpecField({ name, value, required, options, change }: {
  name: string; value: string; required: boolean; options: string[]; change: (value: string) => void;
}) {
  return <div className="purchase-spec">
    <label>{name}{required && " *"}
      <input value={value} aria-label={name} aria-required={required} placeholder={required ? `输入${name}` : "选填"}
        onChange={event => change(event.target.value)} />
    </label>
    {!!options.length && <Choice label={`选择${name}`} options={options} value="" placeholder="选项" onChange={change} />}
  </div>;
}

function ProductFields({ product, change, models, addModel }: CatalogFields & { product: Product; change: (updated: Product) => void }) {
  const [source, setSource] = useState(product.sku || (product.model ? "自定义" : "内置型号"));
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [size, setSize] = useState(12);
  const selected = models.find(item => item.id === product.catalogId && (item.source === "builtin" ? "内置型号" : "手工 SKU") === product.sku);
  const library = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/);
    return models.filter(item => {
      if ((item.source === "builtin" ? "内置型号" : "手工 SKU") !== source) return false;
      const text = `${item.productType} ${item.brand} ${item.model} ${item.year || ""}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
  }, [models, search, source]);
  const linked = !!product.catalogId;
  const required = requiredSpecs(product);
  return <>
    <div className="work-tabs purchase-sources" role="group" aria-label="型号来源">
      {["内置型号", "手工 SKU", "自定义"].map(name => <button key={name} type="button" aria-pressed={source === name}
        onClick={() => {
          setSource(name);
          setSize(12);
          if (name === "自定义") change({ ...product, sku: undefined, catalogId: undefined });
        }}>{name}</button>)}
    </div>
    {source !== "自定义" && <>
      <div className="purchase-find">
        <label className="lookup-field"><Search size={16} />
          <input type="search" aria-label="查找型号" placeholder="搜索品牌、型号或年份" value={search}
            onChange={event => { setSearch(event.target.value); setSize(12); }} />
        </label>
        {source === "手工 SKU" && <button type="button" className="work-tool" onClick={() => setCreating(true)}><Plus size={14} />新增手工 SKU</button>}
      </div>
      <div className="purchase-models purchase-results">
        {library.slice(0, size).map(item => <button type="button" key={item.id} aria-pressed={item === selected}
          onClick={() => change(catalogProduct(item))}>{productName(item)}</button>)}
        {size < library.length && <button type="button" onClick={() => setSize(size + 24)}>显示更多 · 共 {library.length} 款</button>}
        {!library.length && <p className="desk-note">{search ? "没有匹配的型号" : "此目录暂无型号"}</p>}
      </div>
    </>}
    {creating && <ManualSku preset={product} close={() => setCreating(false)} choose={item => {
      addModel(item);
      setSearch(item.model);
      change(catalogProduct(item));
    }} />}
    {linked && !selected && <p className="stock-warning">原型号已停用，入库前请重新选择。</p>}
    <div className="desk-fields">
      <label>产品类型<Choice label="产品类型" value={product.type} options={Object.keys(specifications)} disabled={linked}
        onChange={type => { if (type !== product.type) change({ ...blankProduct, type }); }} /></label>
      <label>型号<input value={product.model} placeholder="输入型号" readOnly={linked} aria-required
        onChange={event => {
          setSource("自定义");
          change({ ...product, model: event.target.value });
        }} /></label>
      <label>品牌<input value={product.brand || ""} placeholder="输入品牌" readOnly={linked} aria-required
        onChange={event => change({ ...product, brand: event.target.value })} /></label>
      <label>年份<input value={product.year || ""} inputMode="numeric" maxLength={4} placeholder="选填" readOnly={linked}
        onChange={event => change({ ...product, year: event.target.value })} /></label>
      {specifications[product.type]?.map(name => <SpecField key={name} name={name} required={required.includes(name)}
        value={product.attributes[name] || ""} options={selected?.[optionKeys[name]] ?? []}
        change={value => change({ ...product, attributes: { ...product.attributes, [name]: value } })} />)}
      {["笔记本电脑", "平板电脑"].includes(product.type) && <label>触屏<Choice label="触屏" value={product.touchScreen === "1" ? "触屏" : product.touchScreen === "0" ? "非触屏" : "未记录"}
        options={["未记录", "非触屏", "触屏"]} onChange={value => change({ ...product, touchScreen: value === "未记录" ? undefined : value === "触屏" ? "1" : "0" })} /></label>}
      <label>SKU 备注<input placeholder="选填" value={product.skuNote || ""} onChange={event => change({ ...product, skuNote: event.target.value })} /></label>
    </div>
  </>;
}

export function EditProduct({ line, count, close, changed, apply, ...catalog }: CatalogFields & {
  line?: PurchaseLine;
  count: number;
  close: () => void;
  changed: () => void;
  apply: (product: Product, note?: string) => void;
}) {
  const [product, setProduct] = useState(() => productFor(line));
  const [note, setNote] = useState(line?.note || "");
  return <ActionDialog title={count > 1 ? `修改 ${count} 台设备的型号与配置` : "选择型号与配置"} onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!product.model.trim()}
      onClick={() => apply(product, count === 1 ? note : undefined)}>{count ? "应用配置" : "加入本单"}</button>
  </>}>
    <ProductFields {...catalog} product={product} change={value => { setProduct(value); changed(); }} />
    {count === 1 && <div className="desk-fields purchase-note"><label className="desk-wide">设备备注
      <input value={note} onChange={event => setNote(event.target.value)} placeholder="选填" />
    </label></div>}
  </ActionDialog>;
}

export function PasteDevices({ preset, input, close, changed, add, ...catalog }: CatalogFields & {
  preset?: PurchaseLine;
  input: string;
  close: () => void;
  changed: () => void;
  add: (rows: Omit<PurchaseLine, "id">[]) => void;
}) {
  const [product, setProduct] = useState(() => productFor(preset));
  const [price, setPrice] = useState(preset && parsePrice(preset.price) !== undefined ? preset.price : "");
  const [note, setNote] = useState(preset?.note || "");
  const [text, setText] = useState(input);
  const rows = pasteLines(text, product, price, note);
  return <ActionDialog wide title="批量录入设备" onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!rows.length} onClick={() => add(rows)}>加入本单 · {rows.length} 台</button>
  </>}>
    <div className="purchase-paste">
      <div><ProductFields {...catalog} product={product} change={value => { setProduct(value); changed(); }} /></div>
      <div className="desk-fields">
        <label className="desk-wide">默认采购单价（元）<input value={price} onChange={event => setPrice(event.target.value)} inputMode="decimal" placeholder="0.00" /></label>
        <label className="desk-wide">统一设备备注<input value={note} onChange={event => setNote(event.target.value)} placeholder="选填" /></label>
        <label className="desk-wide">序列号 SN · 每行一台
          <textarea rows={8} value={text} onChange={event => setText(event.target.value)} placeholder="粘贴表格中的 SN、设备编号、采购价三列，或逐行扫描 SN" />
        </label>
        <p className="desk-wide desk-note">编号和采购价可留空。单行填写的价格优先于默认单价。</p>
      </div>
    </div>
  </ActionDialog>;
}

export function SetPrice({ count, close, apply }: { count: number; close: () => void; apply: (price: string) => void }) {
  const [value, setValue] = useState("");
  return <ActionDialog title={`批量改价 · 已选 ${count} 台`} onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={parsePrice(value) === undefined} onClick={() => apply(value)}>应用到 {count} 台</button>
  </>}>
    <div className="desk-fields"><label className="desk-wide">采购单价（元）
      <input inputMode="decimal" placeholder="0.00" value={value} onChange={event => setValue(event.target.value)} />
    </label></div>
  </ActionDialog>;
}
