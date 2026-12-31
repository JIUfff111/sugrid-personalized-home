import { useRef, useState } from "react";
import { ArrowLeftRight, ArrowDown, ArrowUp, CornerDownLeft } from "lucide-react";
import type { PurchaseCatalog } from "@/modules/catalog/read";
import { requestData } from "@/lib/workspace-api";
import { ActionDialog, Choice } from "./WorkControls";
import { PurchaseModelPicker } from "./PurchaseModelPicker";
import { blankProduct, parsePrice, requiredSpecs, specifications, type Product, type PurchaseLine } from "./purchase-model";
import { catalogProduct, optionKeys, pasteLines, productFor, type CatalogModel } from "./purchase-entry";

type CatalogFields = { models: CatalogModel[]; rows: PurchaseLine[]; addModel: (model: CatalogModel) => void };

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

function useProductEditor(line: PurchaseLine | undefined, changed: () => void) {
  const [product, setProduct] = useState(() => productFor(line));
  const [directory, browse] = useState<Product["sku"]>(product.model ? undefined : "内置型号");
  function change(next: Product) {
    setProduct(next);
    changed();
  }
  return { product, change, directory, browse };
}

type ProductEditor = ReturnType<typeof useProductEditor>;

function PickerFooter({ editor }: { editor: ProductEditor }) {
  return <>
    <span className="model-keys"><ArrowUp size={14} /><ArrowDown size={14} />浏览<CornerDownLeft size={14} />选用</span>
    {editor.product.model && <button type="button" className="desk-secondary" onClick={() => editor.browse(undefined)}>返回配置</button>}
  </>;
}

function ProductFields({ editor, models, rows, addModel }: CatalogFields & { editor: ProductEditor }) {
  const { product, change, directory, browse } = editor;
  const [creating, setCreating] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const selected = models.find(item => item.id === product.catalogId && (item.source === "builtin" ? "内置型号" : "手工 SKU") === product.sku);
  const required = requiredSpecs(product);

  function choose(model: CatalogModel) {
    if (model !== selected) change(catalogProduct(model));
    browse(undefined);
    requestAnimationFrame(() => {
      if (!matchMedia("(pointer: fine)").matches) return;
      const inputs = fields.current?.querySelectorAll<HTMLInputElement>("input[aria-required=true]");
      const target = Array.from(inputs ?? []).find(input => !input.value) ?? inputs?.[0];
      target?.focus({ preventScroll: true });
    });
  }

  return <div className="purchase-editor">
    <PurchaseModelPicker models={models} rows={rows} directory={directory} product={product} browse={browse}
      choose={choose} create={() => setCreating(true)} custom={() => {
        if (product.sku) change({ ...product, sku: undefined, catalogId: undefined });
        browse(undefined);
      }} />
    {creating && <ManualSku preset={product} close={() => setCreating(false)} choose={item => {
      addModel(item);
      choose(item);
    }} />}
    {!directory && <>
      {product.sku && <div className="model-summary">
        <div><strong>{product.model}</strong>
          <small>{[product.brand, product.year, product.type, product.sku].filter(Boolean).join(" · ")}</small>
        </div>
        <button type="button" className="desk-secondary" onClick={() => browse(product.sku)}><ArrowLeftRight size={14} />换型号</button>
      </div>}
      {product.sku && !selected && <p className="stock-warning">原型号已停用，入库前请重新选择。</p>}
      <div className="desk-fields" ref={fields}>
        {!product.sku && <>
          <label>产品类型<Choice label="产品类型" value={product.type} options={Object.keys(specifications)}
            onChange={type => { if (type !== product.type) change({ ...blankProduct, type }); }} /></label>
          <label>型号<input value={product.model} placeholder="输入型号" aria-required
            onChange={event => change({ ...product, model: event.target.value })} /></label>
          <label>品牌<input value={product.brand || ""} placeholder="输入品牌" aria-required
            onChange={event => change({ ...product, brand: event.target.value })} /></label>
          <label>年份<input value={product.year || ""} inputMode="numeric" maxLength={4} placeholder="选填"
            onChange={event => change({ ...product, year: event.target.value })} /></label>
        </>}
        {specifications[product.type]?.map(name => <SpecField key={name} name={name} required={required.includes(name)}
          value={product.attributes[name] || ""} options={selected?.[optionKeys[name]] ?? []}
          change={value => change({ ...product, attributes: { ...product.attributes, [name]: value } })} />)}
        {["笔记本电脑", "平板电脑"].includes(product.type) && <label>触屏<Choice label="触屏" value={product.touchScreen === "1" ? "触屏" : product.touchScreen === "0" ? "非触屏" : "未记录"}
          options={["未记录", "非触屏", "触屏"]} onChange={value => change({ ...product, touchScreen: value === "未记录" ? undefined : value === "触屏" ? "1" : "0" })} /></label>}
        <label>SKU 备注<input placeholder="选填" value={product.skuNote || ""} onChange={event => change({ ...product, skuNote: event.target.value })} /></label>
      </div>
    </>}
  </div>;
}

export function EditProduct({ line, count, close, changed, apply, ...catalog }: CatalogFields & {
  line?: PurchaseLine;
  count: number;
  close: () => void;
  changed: () => void;
  apply: (product: Product, note?: string) => void;
}) {
  const editor = useProductEditor(line, changed);
  const { product, directory } = editor;
  const [note, setNote] = useState(line?.note || "");
  return <ActionDialog title={count > 1 ? `修改 ${count} 台设备的型号与配置` : "选择型号与配置"} onClose={close} footer={<>
    {directory && <PickerFooter editor={editor} />}
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    {!directory && <button type="button" className="button button-primary work-action" disabled={!product.model.trim()}
      onClick={() => apply(product, count === 1 ? note : undefined)}>{count > 1 ? `应用到 ${count} 台` : count ? "应用配置" : "加入本单"}</button>}
  </>}>
    <ProductFields {...catalog} editor={editor} />
    {!directory && count === 1 && <div className="desk-fields purchase-note"><label className="desk-wide">设备备注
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
  const editor = useProductEditor(preset, changed);
  const { product, directory } = editor;
  const [price, setPrice] = useState(preset && parsePrice(preset.price) !== undefined ? preset.price : "");
  const [note, setNote] = useState(preset?.note || "");
  const [text, setText] = useState(input);
  const rows = pasteLines(text, product, price, note);
  return <ActionDialog wide title="批量录入设备" onClose={close} footer={<>
    {directory && <PickerFooter editor={editor} />}
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    {(!directory || !product.model) && <button type="button" className="button button-primary work-action" disabled={!rows.length} onClick={() => add(rows)}>
      {directory ? "先录入 SN" : "加入本单"} · {rows.length} 台</button>}
  </>}>
    <div className="purchase-paste">
      <ProductFields {...catalog} editor={editor} />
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
