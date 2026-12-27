import { useState } from "react";
import { ActionDialog, Choice } from "./WorkControls";
import { blankProduct, parsePrice, requiredSpecs, specifications, type Product, type PurchaseLine } from "./purchase-model";
import { addManualProduct, purchaseCatalog } from "./use-purchase-preview";

function productFor(line?: PurchaseLine): Product {
  if (!line) return blankProduct;
  const { model, type, attributes, sku, brand, year, skuNote, touchScreen } = line;
  return { model, type, attributes, sku, brand, year, skuNote, touchScreen };
}

function ManualSku({ preset, close, choose }: { preset: Product; close: () => void; choose: (item: Product) => void }) {
  const [type, setType] = useState(preset.type);
  const [brand, setBrand] = useState(preset.brand || "");
  const [model, setModel] = useState(preset.model);
  const [year, setYear] = useState(preset.year || "");
  const [error, setError] = useState("");
  function create() {
    if (!brand.trim() || !model.trim() || /^\d{4}$/.test(model.trim())) return setError("请填写品牌和完整型号。");
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1900 || Number(year) > 2100)) return setError("年份应在 1900 至 2100 之间。");
    const item: Product = { sku: "手工 SKU", type, brand: brand.trim(), model: model.trim(), year,
      attributes: type === preset.type ? preset.attributes : {} };
    if (!addManualProduct(item)) return setError("该型号已在手工库中，请返回选择已有型号。");
    choose(item);
    close();
  }
  return <ActionDialog title="新增手工 SKU" onClose={close} footer={<>
    {error && <span role="alert" className="stock-warning">{error}</span>}
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" onClick={create}>建档并选用</button>
  </>}>
    <div className="desk-fields">
      <label>产品类型<Choice label="新型号类型" options={Object.keys(specifications)} value={type} onChange={setType} /></label>
      <label>品牌<input maxLength={80} value={brand} onChange={event => setBrand(event.target.value)} /></label>
      <label>型号<input maxLength={160} value={model} onChange={event => setModel(event.target.value)} /></label>
      <label>年份<input inputMode="numeric" maxLength={4} placeholder="选填" value={year} onChange={event => setYear(event.target.value)} /></label>
    </div>
    <p className="desk-note">建档后可继续填写配置，刷新页面恢复示例目录。</p>
  </ActionDialog>;
}

function ProductFields({ product, change }: { product: Product; change: (updated: Product) => void }) {
  const [source, setSource] = useState(product.sku || (product.model ? "自定义" : "内置型号"));
  const [creating, setCreating] = useState(false);
  const modelLibrary = purchaseCatalog.useSnapshot();
  const library = Object.values(modelLibrary).filter(item => item.sku === source);
  const manual = product.sku === "手工 SKU";
  const required = requiredSpecs(product);
  return <>
    <div className="work-tabs purchase-sources" role="group" aria-label="型号来源">
      {["内置型号", "手工 SKU", "自定义"].map(name => <button key={name} type="button" aria-pressed={source === name}
        onClick={() => {
          setSource(name);
          if (name === "自定义") change({ ...product, sku: undefined });
        }}>{name}</button>)}
    </div>
    {source !== "自定义" && <div className="purchase-models">{library.map(item => <button type="button" key={[item.type, item.brand, item.model, item.year].join("-")}
      aria-pressed={item.sku === product.sku && item.model === product.model && item.brand === product.brand && item.year === product.year}
      onClick={() => change(item)}>{[item.brand, item.model, item.year].filter(Boolean).join(" ")}</button>)}
      {source === "手工 SKU" && <button type="button" onClick={() => setCreating(true)}>＋ 新增手工 SKU</button>}
    </div>}
    {creating && <ManualSku preset={product} close={() => setCreating(false)} choose={change} />}
    <div className="desk-fields">
      <label>产品类型<Choice label="产品类型" value={product.type} options={Object.keys(specifications)} disabled={manual}
        onChange={type => {
          if (type === product.type) return;
          setSource("自定义");
          change({ ...blankProduct, type });
        }} /></label>
      <label>型号<input value={product.model} placeholder="输入型号" readOnly={manual} aria-required
        onChange={event => {
          setSource("自定义");
          change({ ...product, model: event.target.value, sku: undefined });
        }} /></label>
      {source !== "内置型号" && <>
        <label>品牌<input value={product.brand || ""} placeholder="输入品牌" readOnly={manual} onChange={event => change({ ...product, brand: event.target.value })} /></label>
        <label>年份<input value={product.year || ""} inputMode="numeric" maxLength={4} placeholder="选填" readOnly={manual} onChange={event => change({ ...product, year: event.target.value })} /></label>
      </>}
      {specifications[product.type].map(name => <label key={name}>{name}
        <input value={product.attributes[name] || ""} aria-required={required.includes(name)} placeholder={required.includes(name) ? `输入${name}` : "选填"}
          onChange={event => change({ ...product, attributes: { ...product.attributes, [name]: event.target.value } })} />
      </label>)}
      {product.type === "笔记本电脑" && <label>触屏<Choice label="触屏" value={product.touchScreen === "1" ? "触屏" : "非触屏"}
        options={["非触屏", "触屏"]} onChange={value => change({ ...product, touchScreen: value === "触屏" ? "1" : "0" })} /></label>}
      <label>SKU 备注<input placeholder="选填" value={product.skuNote || ""} onChange={event => change({ ...product, skuNote: event.target.value })} /></label>
    </div>
  </>;
}

export function EditProduct({ line, count, close, changed, apply }: {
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
    <ProductFields product={product} change={value => { setProduct(value); changed(); }} />
    {count === 1 && <div className="desk-fields purchase-note"><label className="desk-wide">设备备注
      <input value={note} onChange={event => setNote(event.target.value)} placeholder="选填" />
    </label></div>}
  </ActionDialog>;
}

export function PasteDevices({ preset, input, close, changed, add }: {
  preset?: PurchaseLine;
  input: string;
  close: () => void;
  changed: () => void;
  add: (rows: Omit<PurchaseLine, "id">[]) => void;
}) {
  const [product, setProduct] = useState(() => productFor(preset));
  const [price, setPrice] = useState(preset?.price || "");
  const [note, setNote] = useState(preset?.note || "");
  const [text, setText] = useState(input);
  const rows = text.split(/\r?\n/).filter(row => row.trim()).map(row => {
    const [sn, code = "", amount = ""] = row.split("\t");
    return { ...product, sn: sn.trim(), code: code.trim(), price: amount.trim() || price, note };
  });
  return <ActionDialog wide title="批量录入设备" onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!rows.length} onClick={() => add(rows)}>加入本单 · {rows.length} 台</button>
  </>}>
    <div className="purchase-paste">
      <div><ProductFields product={product} change={value => { setProduct(value); changed(); }} /></div>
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
