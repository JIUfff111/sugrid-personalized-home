import { ArrowLeft, ArrowRight, ClipboardPlus, History, Plus, Tags, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useId, useRef, useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { devices, warehouseOptions } from "../original-home/inventory-totals";
import { ActionDialog, Choice } from "./WorkControls";
import { channels, suppliers } from "./directory-data";
import { StockSelection, TradeConfirmation } from "./trade-controls";
import { purchaseLedger, salesLedger } from "./trade-samples";

const types = ["笔记本电脑", "平板电脑", "手机", "显卡"];
type Line = { id: number; model?: string; spec?: string; type?: string; sn?: string; price?: string; code?: string };
type Model = { model: string; spec: string; type: string };
const manualSkus: Record<string, Model> = {
  x1: { model: "联想 ThinkPad X1 Carbon", spec: "32 GB · 1 TB", type: types[0] },
  elite: { model: "惠普 EliteBook 840", spec: "16 GB · 512 GB", type: types[0] },
};
const builtInSkus: Model[] = [
  { model: "MacBook Pro 14", spec: "M4 Pro · 24 GB · 512 GB", type: "笔记本电脑" },
  { model: "iPad Air 11", spec: "M3 · 星光色 · 128 GB", type: "平板电脑" },
  { model: "iPhone 16 Pro", spec: "原色钛金属 · 256 GB", type: "手机" },
  { model: "GeForce RTX 4070", spec: "12 GB · GDDR6X", type: "显卡" },
];

function ModelPicker({ select, close }: { select: (item: Model) => void; close: () => void }) {
  const [manual, setManual] = useState(false);
  const items = manual ? Object.values(manualSkus) : builtInSkus;
  return <ActionDialog title="选择型号" onClose={close}>
    <div className="work-tabs" role="group" aria-label="型号来源">
      <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>内置型号</button>
      <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>手工 SKU</button>
    </div>
    {items.map(item => <button type="button" className="trade-line trade-model" key={item.model} onClick={() => select(item)}>
      <span>{item.model}<small>{item.type} · {item.spec}</small></span><Plus size={16} />
    </button>)}
  </ActionDialog>;
}

function BatchEntry({ add, close }: { add: (items: Omit<Line, "id">[]) => void; close: () => void }) {
  const id = useId();
  const [sns, setSns] = useState("");
  const [model, setModel] = useState<Model>();
  const presets = [...builtInSkus, ...Object.values(manualSkus)];
  const serials = sns.split(/\r?\n/).filter(row => row.trim()).map(row => {
    const [sn, code = ""] = row.split("\t");
    return { sn: sn.trim(), code: code.trim() };
  });
  return <ActionDialog title="批量录入设备" onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="submit" form={id} disabled={!serials.length} className="button button-primary work-action">加入本单 · {serials.length} 台</button>
  </>}>
    <form className="desk-fields" id={id} autoComplete="off" onSubmit={event => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      add(serials.map(item => ({ ...fields, ...item })));
    }}>
      <label className="desk-wide">内置型号与手工 SKU<Choice label="内置型号与手工 SKU" options={presets.map(item => item.model)}
        onChange={name => setModel(presets.find(item => item.model === name))} placeholder="选择已有型号，或在下方手动输入" /></label>
      <label>产品类型<Choice key={model?.model} name="type" label="产品类型" options={types} defaultValue={model?.type} /></label>
      <label>品牌与型号<input key={model?.model} name="model" placeholder="输入品牌与型号" defaultValue={model?.model} /></label>
      <label>配置<input key={model?.model} name="spec" placeholder="容量、颜色等" defaultValue={model?.spec} /></label>
      <label>采购单价（元）<input name="price" inputMode="decimal" placeholder="0.00" /></label>
      <label className="desk-wide">序列号 SN<textarea className="trade-serials" value={sns} onChange={event => setSns(event.target.value)}
        rows={5} placeholder="每行一个序列号，可从表格粘贴 SN 和设备编号两列" /></label>
    </form>
  </ActionDialog>;
}

function RecentSales({ close }: { close: () => void }) {
  const [selected, setSelected] = useState<typeof salesLedger[number]>();
  if (selected) return <TradeConfirmation action="撤销销售" scope={`${selected.number} · ${selected.channel}，${selected.items.length} 台，原成交金额 ¥${selected.amount}。`}
    close={() => setSelected(undefined)} />;
  return <ActionDialog wide title="最近出库" onClose={close}>
    {salesLedger.map(order => <div className="trade-line" key={order.number}>
      <span>{order.number} · {order.channel}<small>{order.date} · {order.items.map(item => item.sn).join("、")}</small></span>
      <span>¥{order.amount}</span>
      {order.status === "已撤销" ? <span>已撤销</span>
        : <button type="button" className="desk-secondary" onClick={() => setSelected(order)}>撤销销售</button>}
    </div>)}
  </ActionDialog>;
}

function Review({ sale, data, lines, close, editSn }: {
  sale: boolean;
  data: FormData;
  lines: Line[];
  close: () => void;
  editSn: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [conflict, setConflict] = useState(false);
  const action = sale ? "销售出库" : "整单入库";
  const partner = sale ? "销售渠道" : "供应商";
  const value = (name: string) => String(data.get(name) || "").trim();
  const fields = sale ? [partner, "销售日期", "销售订单号", "物流单号"] : [partner, "采购日期", "供应商订单号", "入库仓库", "采购人"];
  if (confirming) return <TradeConfirmation action={action} close={close} print={!sale}
    scope={`${value(partner) || "未填写"} · ${value(sale ? "销售订单号" : "入库仓库") || "未填写"}，共 ${lines.length} 台。`} />;
  if (conflict) return <ActionDialog title="序列号冲突示例" onClose={() => setConflict(false)} footer={<>
    <button type="button" className="desk-secondary" onClick={() => setConflict(false)}>返回核对</button>
    <button type="button" className="button button-primary work-action" onClick={editSn}>修改序列号</button>
  </>}>
    <p className="trade-scope">第 1 行 · {value(`sn-${lines[0].id}`) || "MB14CN0826"}</p>
    <p className="desk-note">该序列号已在其他设备档案中使用。请修改或移除冲突明细，再核对整张采购单。</p>
  </ActionDialog>;
  return <ActionDialog wide title={sale ? "核对销售单" : "核对采购单"} onClose={close} footer={<>
    {!sale && <button type="button" className="trade-delete" onClick={() => setConflict(true)}>查看冲突示例</button>}
    <button type="button" className="desk-secondary" onClick={close}>继续编辑</button>
    <button type="button" className="button button-primary work-action" onClick={() => setConfirming(true)}>{action}</button>
  </>}>
    <dl className="trade-summary">{fields.map(name => <div key={name}><dt>{name}</dt><dd>{value(name) || "未填写"}</dd></div>)}</dl>
    {value("备注") && <p className="trade-scope">{value("备注")}</p>}
    <h3 className="trade-scope">设备明细 · {lines.length} 台</h3>
    {lines.map(({ id, code, model, sn, spec }) => {
      const ram = value(`ram-${id}`);
      const storage = value(`storage-${id}`);
      const price = value(`price-${id}`);
      return <div className="trade-line" key={id}>
        <span>{model && sale ? model : value(`model-${id}`) || "未填写型号"}
          <small>{sale ? `${code} · ${spec}` : [value(`type-${id}`), value(`spec-${id}`)].filter(Boolean).join(" · ")}</small>
          {(ram || storage) && <small>配置变更 · {[ram && `内存 ${ram}`, storage && `硬盘 ${storage}`].filter(Boolean).join(" · ")}</small>}
          {value(`note-${id}`) && <small>{value(`note-${id}`)}</small>}
        </span>
        <span>{sale ? sn : value(`sn-${id}`) || "未填写 SN"}
          {!sale && value(`code-${id}`) && <small>设备编号 {value(`code-${id}`)}</small>}
        </span>
        <span>{price ? `¥${price}` : "未填价格"}</span>
      </div>;
    })}
  </ActionDialog>;
}

export function DocumentForm({ entry }: { entry: "sale" | "purchase" }) {
  const params = useSearchParams();
  const sale = entry === "sale";
  const action = sale ? "销售" : "采购";
  const draft = sale ? undefined : purchaseLedger.find(order => order.draft && order.number === params.get("orderNumber"));
  const [lines, setLines] = useState<Line[]>(() => {
    if (sale) return devices.filter(item => item.code === params.get("inventoryId")).map(item => ({ ...item, id: 0 }));
    if (draft) return draft.items.map((item, id) => ({ ...item, id }));
    return [{ ...manualSkus[params.get("manualSkuId") || ""], id: 0 }];
  });
  const nextId = useRef(lines.length);
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [modal, setModal] = useState<"pick" | "model" | "batch" | "recent" | "draft">();
  const [review, setReview] = useState<FormData>();
  const close = () => setModal(undefined);

  function add(items: Omit<Line, "id">[]) {
    const fresh = items.map(item => ({ ...item, id: nextId.current++ }));
    const empty = (modal === "batch" || modal === "model") && lines.length === 1 && form.current && Array.from(new FormData(form.current))
      .every(([key, value]) => !key.endsWith(`-${lines[0].id}`) || !value);
    setLines(empty ? fresh : [...lines, ...fresh]);
    close();
  }

  return <>
    <form ref={form} className="work-document trade-document" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (lines.length) setReview(new FormData(event.currentTarget));
    }}>
      <header>
        <h2>{draft ? `编辑草稿 · ${draft.number}` : `${action}信息`}</h2>
        <div className="desk-actions">
          {sale && <button type="button" onClick={() => setModal("recent")}><History size={15} />最近出库</button>}
          <IntentLink href={entryHref(sale ? "records" : "orders")}><ArrowLeft size={15} />{sale ? "销售记录" : "采购订单"}</IntentLink>
        </div>
      </header>
      <fieldset className="document-fields">
        {sale ? <label>销售渠道<Choice name="销售渠道" label="销售渠道" options={channels}
          defaultValue={channels.find(name => name === params.get("channel"))} /></label>
          : <label>供应商<Choice name="供应商" label="供应商" options={suppliers}
            defaultValue={draft?.supplier || suppliers.find(name => name === params.get("supplier"))} /></label>}
        <label>{action}日期<input name={`${action}日期`} defaultValue={draft?.date} placeholder="YYYY-MM-DD" /></label>
        {sale ? <>
          <label>销售订单号<input name="销售订单号" placeholder="输入销售单号" /></label>
          <label>物流单号<input name="物流单号" placeholder="选填" /></label>
        </> : <>
          <label>供应商订单号<input name="供应商订单号" placeholder="输入外部单号" defaultValue={draft?.external} /></label>
          <label>入库仓库<Choice name="入库仓库" label="入库仓库" options={warehouseOptions}
            defaultValue={draft?.warehouse || warehouseOptions.find(name => name === params.get("warehouseId")) || warehouseOptions[0]} /></label>
          <label>采购人<input name="采购人" placeholder="输入姓名" defaultValue={draft?.buyer || "陈晓"} /></label>
        </>}
      </fieldset>
      <header>
        <h2>设备明细 <small>{lines.length} 台</small></h2>
        <div className="desk-actions">
          {!sale && <button type="button" onClick={() => setModal("model")}><Tags size={16} />选择型号</button>}
          {!sale && <button type="button" onClick={() => setModal("batch")}><ClipboardPlus size={16} />批量录入</button>}
          <button type="button" className="desk-secondary" onClick={() => {
            if (!sale) return add([{}]);
            setPending([]);
            setModal("pick");
          }}><Plus size={16} />添加设备</button>
        </div>
      </header>
      {!lines.length && <p className="trade-placeholder" role="status">从在库清单添加设备，支持按型号、编号或 SN 多选。</p>}
      {lines.map((line, index) => <fieldset key={line.id} className="document-fields device-fields trade-device" aria-label={`设备 ${index + 1}`}>
        {sale ? <div className="trade-product"><strong>{line.model}</strong><small>{line.code} · {line.sn}</small><small>{line.spec}</small></div> : <>
          <label>产品类型<Choice name={`type-${line.id}`} label="产品类型" options={types} defaultValue={line.type} /></label>
          <label>品牌与型号<input name={`model-${line.id}`} placeholder="输入品牌与型号" defaultValue={line.model} /></label>
          <label>配置<input name={`spec-${line.id}`} placeholder="内存、容量等" defaultValue={line.spec} /></label>
          <label>序列号 SN<input name={`sn-${line.id}`} placeholder="扫描或输入 SN" defaultValue={line.sn} /></label>
          <label>设备编号<input name={`code-${line.id}`} placeholder="选填" defaultValue={line.code} /></label>
        </>}
        <label>{sale ? "成交价" : "采购价"}（元）<input name={`price-${line.id}`} inputMode="decimal" defaultValue={line.price} placeholder="0.00" /></label>
        <label>设备备注<input name={`note-${line.id}`} placeholder="选填" /></label>
        {(sale || lines.length > 1) && <button type="button" className="icon-button" aria-label={`移除设备 ${index + 1}`}
          onClick={() => setLines(lines.filter(item => item.id !== line.id))}><X size={16} /></button>}
        {sale && <details className="trade-spec">
          <summary>变更内存或硬盘</summary>
          <div className="desk-fields">
            <label>新内存<input name={`ram-${line.id}`} placeholder="如 32 GB" /></label>
            <label>新硬盘<input name={`storage-${line.id}`} placeholder="如 1 TB" /></label>
          </div>
        </details>}
      </fieldset>)}
      <label>备注<input name="备注" placeholder="整单备注（选填）" /></label>
      <footer>
        <span>演示单据</span>
        <div className="desk-actions">
          {!sale && <button className="desk-secondary" type="button" onClick={() => setModal("draft")}>保存草稿</button>}
          <button className="button button-primary work-action" type="submit" disabled={!lines.length}>核对单据<ArrowRight size={16} /></button>
        </div>
      </footer>
    </form>
    {modal === "model" && <ModelPicker select={item => add([item])} close={close} />}
    {modal === "batch" && <BatchEntry add={add} close={close} />}
    {modal === "pick" && <ActionDialog wide title="选择在库设备" onClose={close} footer={<>
      <button type="button" className="desk-secondary" onClick={close}>取消</button>
      <button type="button" disabled={!pending.length} className="button button-primary work-action"
        onClick={() => add(devices.filter(item => pending.includes(item.code)))}>加入本单 · {pending.length} 台</button>
    </>}>
      <StockSelection selected={pending} change={setPending} excluded={lines.map(line => line.code || "")} />
    </ActionDialog>}
    {modal === "recent" && <RecentSales close={close} />}
    {modal === "draft" && <TradeConfirmation action="保存草稿" scope={`采购草稿 · ${lines.length} 行设备明细`} close={close} />}
    {review && <Review sale={sale} data={review} lines={lines} close={() => setReview(undefined)} editSn={() => {
      setReview(undefined);
      requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>(`[name="sn-${lines[0].id}"]`)?.focus());
    }} />}
  </>;
}
