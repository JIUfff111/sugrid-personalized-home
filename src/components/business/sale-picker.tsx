import { useMemo, useRef, useState } from "react";
import { ClipboardList, Plus, ScanLine } from "lucide-react";
import { warehouseOptions, type Device } from "../original-home/inventory-totals";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { money } from "./sale-data";
import { useInventoryPreview } from "./use-inventory-preview";
import { useSalePreview } from "./use-sale-preview";

export function useSaleStock() {
  const orders = useSalePreview();
  const devices = useInventoryPreview();
  return useMemo(() => {
    const sold = new Map<string, string>();
    for (const order of orders) {
      if (order.status !== "有效销售") continue;
      for (const item of order.items) if (!sold.has(item.code)) sold.set(item.code, order.number);
    }
    for (const item of devices) if (item.business.includes("sales")) sold.delete(item.code);
    const stock = devices.filter(item => item.business.includes("sales") || sold.has(item.code));
    return { stock, sold };
  }, [orders, devices]);
}

type Selection = {
  inventory: ReturnType<typeof useSaleStock>;
  selected: string[];
  add: (items: Device[]) => void;
};

function matching(stock: Device[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return stock.filter(device => {
    const text = [device.sn, device.code, device.type, device.brand, device.model, device.spec,
      device.ram, device.storage, device.cpu, device.color, device.screen].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

function Picker({ inventory, query, selected, add, close }: Selection & { query: string; close: () => void }) {
  const [search, setSearch] = useState(query);
  const [warehouse, setWarehouse] = useState("全部仓库");
  const [pending, setPending] = useState<Device[]>([]);
  const rows = matching(inventory.stock, search).filter(item => warehouse === "全部仓库" || item.warehouse === warehouse);
  const available = rows.filter(item => !selected.includes(item.code) && !inventory.sold.has(item.code));
  const checked = available.length > 0 && available.every(item => pending.includes(item));
  return <ActionDialog wide title="选择在库设备" onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!pending.length} onClick={() => add(pending)}>加入本单 · {pending.length} 台</button>
  </>}>
    <div className="sale-pick-search">
      <Choice label="选择出库仓库" value={warehouse} onChange={setWarehouse} options={["全部仓库", ...warehouseOptions]} />
      <ListSearch value={search} change={setSearch} placeholder="品牌、型号、配置、编号或 SN" />
    </div>
    <div className="sale-pick-meta">
      <label><input className="desk-check" type="checkbox" disabled={!available.length} checked={checked} onChange={() => {
        const outside = pending.filter(item => !available.includes(item));
        setPending(checked ? outside : [...outside, ...available]);
      }} />全选可用结果 · {available.length} 台</label>
      {pending.length > 0 && <button onClick={() => setPending([])}>清空已选 {pending.length} 台</button>}
    </div>
    {pending.length > 0 && <div className="sale-selection" aria-label="当前已选">
      {pending.map(item => <button key={item.code} aria-label={`取消选择 ${item.code}`} onClick={() => setPending(pending.filter(row => row !== item))}>{item.code} ×</button>)}
    </div>}
    {rows.map(item => {
      const existing = selected.includes(item.code);
      const order = inventory.sold.get(item.code);
      return <label className="sale-choice-row" key={item.code}>
        <input type="checkbox" className="desk-check" disabled={existing || !!order} checked={existing || pending.includes(item)}
          onChange={event => setPending(event.target.checked ? [...pending, item] : pending.filter(row => row !== item))} />
        <span><strong>{item.model}</strong><small>{item.spec}</small></span>
        <span>{item.code}<small>{item.sn}</small></span>
        <span>{item.warehouse}<small>{order ? `已出库 ${order}` : existing ? "已在本单" : `成本 ${money(item.cost)}`}</small></span>
      </label>;
    })}
    {!rows.length && <div className="work-empty">未找到可售设备<button onClick={() => { setWarehouse("全部仓库"); setSearch(""); }}>清空筛选</button></div>}
  </ActionDialog>;
}

function Batch({ inventory, value, selected, add, close }: Selection & { value: string; close: () => void }) {
  const [text, setText] = useState(value);
  const codes = new Set(selected);
  const items: Device[] = [];
  const problems: string[] = [];
  const terms = text.trim().split(/[\n,，;；\t ]+/).filter(Boolean);
  const overflow = terms.length > 100;
  terms.slice(0, 100).forEach((part, index) => {
    const id = part.trim().toUpperCase();
    if (!id) return;
    const item = inventory.stock.find(row => row.sn.toUpperCase() === id || row.code.toUpperCase() === id);
    const order = item && inventory.sold.get(item.code);
    if (order) {
      problems.push(`第 ${index + 1} 项　${id} · 已出库 ${order}`);
      return;
    }
    if (!item || codes.has(item.code)) {
      const reason = !item ? "未找到可售设备" : selected.includes(item.code) ? "本单已添加" : "本批重复";
      problems.push(`第 ${index + 1} 项　${id} · ${reason}`);
      return;
    }
    codes.add(item.code);
    items.push(item);
  });
  return <ActionDialog title="批量添加设备" onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={!items.length || overflow} onClick={() => add(items)}>加入匹配的 {items.length} 台</button>
  </>}>
    <div className="desk-fields"><label className="desk-wide">序列号或设备编号
      <textarea rows={5} value={text} onChange={event => setText(event.target.value)} placeholder="每行一台，可直接从表格粘贴" />
    </label></div>
    {overflow && <p className="sale-warning" role="alert">检测到 {terms.length} 项，每次最多 100 项，请分批粘贴。</p>}
    <h3 className="trade-scope" aria-live="polite">匹配 {items.length} 台 · 跳过 {problems.length} 项</h3>
    {problems.map(problem => <p className="sale-warning" key={problem}>{problem}</p>)}
    {items.map(item => <div className="trade-line" key={item.code}><span>{item.model}<small>{item.code} · {item.sn}</small></span>{item.warehouse}</div>)}
  </ActionDialog>;
}

export function SalePicker({ inventory, selected, add }: Selection) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [batch, setBatch] = useState<string>();
  const [picker, setPicker] = useState(false);
  const [notice, setNotice] = useState("");
  const matches = matching(inventory.stock, query);
  const candidates = matches.filter(item => !selected.includes(item.code) && !inventory.sold.has(item.code));
  function append(items: Device[]) {
    add(items);
    setBatch(undefined);
    setPicker(false);
    setQuery("");
    setNotice("");
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  }
  function quickAdd() {
    const term = query.trim();
    if (/[,，;；]/.test(term)) return setBatch(term);
    if (matches.length > 1 || !term) return setPicker(true);
    const machine = matches[0];
    if (machine && inventory.sold.has(machine.code)) setNotice(`${machine.code} 已出库 · ${inventory.sold.get(machine.code)}`);
    else if (machine && !selected.includes(machine.code)) return append([machine]);
    else setNotice(machine ? `${machine.code} 已在本单中` : `未找到可售设备「${term}」`);
    input.current?.select();
  }
  return <>
    <div className="sale-quick">
      <div className="sale-scan">
        <ScanLine size={19} aria-hidden />
        <input ref={input} aria-label="快速添加设备" placeholder="扫描或输入 SN、编号、型号，回车添加" value={query}
          onPaste={event => {
            const text = event.clipboardData.getData("text").trim();
            if (!/[\n\t,，;；]/.test(text)) return;
            event.preventDefault();
            setBatch(text);
          }}
          onChange={event => { setNotice(""); setQuery(event.target.value); }}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) quickAdd();
          }} />
        {query.trim() && <button onClick={quickAdd}>添加</button>}
      </div>
      <button className="work-tool" onClick={() => setBatch("")}><ClipboardList size={16} />批量粘贴</button>
      <button className="desk-secondary" onClick={() => setPicker(true)}><Plus size={16} />选择设备</button>
    </div>
    {notice && <p className="sale-warning" role="status">{notice}</p>}
    {(!selected.length || query.trim()) && candidates.length > 0 && <div className="sale-available">
      <div className="sale-pick-meta"><span>可售设备 · {candidates.length} 台</span><button onClick={() => setPicker(true)}>按仓库筛选并多选</button></div>
      {candidates.slice(0, 4).map(item => <button className="sale-choice-row" key={item.code} onClick={() => append([item])}>
        <item.icon size={18} aria-hidden />
        <span><strong>{item.model}</strong><small>{item.spec}</small></span>
        <span>{item.code}<small>{item.sn}</small></span>
        <span>{item.warehouse}<small>成本 {money(item.cost)}</small></span>
        <span><Plus size={15} />加入</span>
      </button>)}
      {candidates.length > 4 && <button className="work-tool sale-more" onClick={() => setPicker(true)}>查看全部 {candidates.length} 台</button>}
    </div>}
    {picker && <Picker inventory={inventory} query={query} selected={selected} add={append} close={() => setPicker(false)} />}
    {batch !== undefined && <Batch inventory={inventory} value={batch} selected={selected} add={append} close={() => setBatch(undefined)} />}
  </>;
}
