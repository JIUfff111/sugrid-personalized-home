import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ClipboardList, Laptop, Plus, ScanLine, Smartphone, Tablet } from "lucide-react";
import { requestData } from "@/lib/workspace-api";
import type { SaleDesk, SaleDevice } from "@/modules/sales/types";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { DeviceNumbers } from "./CopyValue";
import { ListSearch } from "./ListTools";
import { ActionDialog, Choice } from "./WorkControls";
import { money, saleLookup, saleSelection, warehouseChoices } from "./sale-entry";

type Lookup = Pick<SaleDesk, "items" | "rejected" | "duplicates" | "total" | "page" | "pageSize">;
type Scope = { endpoint: string; label: string };
const saleScope: Scope = { endpoint: "/api/sales", label: "可售" };

function lookupUrl(scope: Scope, params: URLSearchParams) {
  return scope.endpoint + (scope.endpoint.includes("?") ? "&" : "?") + params;
}

type Selection = { selected: string[]; add: (items: SaleDevice[]) => void };
type PickerProps = Selection & { close: () => void; scope: Scope };

function DeviceInfo({ item, selected }: { item: SaleDevice; selected?: boolean }) {
  return <>
    <span><strong>{item.product}</strong><small>{item.config}</small></span>
    <span>{item.sn}{item.itemNumber && <small>{item.itemNumber}</small>}{item.purchaseOrderNo && <small>{item.purchaseOrderNo}</small>}</span>
    <span>{item.warehouseName}<small>{selected ? "已在本单" : `成本 ${money(item.purchasePrice)}`}</small></span>
  </>;
}

function Picker({ query, selected, add, close, warehouses, scope }: PickerProps & { query: string; warehouses: SaleDesk["warehouses"] }) {
  const [search, setSearch] = useState(query);
  const [warehouseId, setWarehouse] = useState("");
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<SaleDevice[]>([]);
  const options = warehouseChoices(warehouses);
  const params = new URLSearchParams({ search, warehouseId, page: String(page), limit: "20", lookup: "1" });
  const { data, loading, error, retry } = useWorkspaceData<Lookup>(lookupUrl(scope, params));
  const available = data?.items.filter(item => !selected.includes(item.id)) ?? [];
  const checkedIds = new Set(pending.map(item => item.id));
  const checked = available.length > 0 && available.every(item => checkedIds.has(item.id));
  const remove = (id: string) => setPending(pending.filter(row => row.id !== id));
  return <ActionDialog wide focusFirstField title={`选择${scope.label}设备`} onClose={close} footer={<>
    <button type="button" className="desk-secondary" onClick={close}>取消</button>
    <button type="button" className="button button-primary work-action" disabled={!pending.length} onClick={() => add(pending)}>加入本单 · {pending.length} 台</button>
  </>}>
    <div className="sale-pick-search">
      <Choice label="选择设备仓库" placeholder="全部仓库" value={options.find(item => item.id === warehouseId)?.label || ""}
        onChange={label => { setWarehouse(options.find(item => item.label === label)?.id || ""); setPage(1); }}
        options={["", ...options.map(item => item.label)]} />
      <ListSearch value={search} change={value => { setSearch(value); setPage(1); }} placeholder="品牌、型号、配置、编号或 SN" />
    </div>
    <div className="sale-pick-meta">
      <label><input className="desk-check" type="checkbox" disabled={!available.length} checked={checked} onChange={() => {
        const pageIds = new Set(available.map(item => item.id));
        const outside = pending.filter(item => !pageIds.has(item.id));
        setPending(checked ? outside : [...outside, ...available]);
      }} />全选本页可用设备 · {available.length} 台</label>
      {pending.length > 0 && <button onClick={() => setPending([])}>清空已选 {pending.length} 台</button>}
    </div>
    {pending.length > 0 && <div className="sale-selection" aria-label="当前已选">
      {pending.map(item => <button key={item.id} aria-label={`取消选择 ${item.sn}`} onClick={() => remove(item.id)}>{item.sn} ×</button>)}
    </div>}
    {data?.items.map(item => {
      const existing = selected.includes(item.id);
      return <label className="sale-choice-row" key={item.id}>
        <input type="checkbox" className="desk-check" disabled={existing} checked={existing || checkedIds.has(item.id)}
          onChange={event => event.target.checked ? setPending([...pending, item]) : remove(item.id)} />
        <DeviceInfo item={item} selected={existing} />
      </label>;
    })}
    {loading && <div className="work-empty" role="status">正在查找设备…</div>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {data && !data.total && <div className="work-empty">未找到{scope.label}设备<button onClick={() => { setWarehouse(""); setSearch(""); setPage(1); }}>清空筛选</button></div>}
    {data && data.total > data.pageSize && <nav className="stock-pages" aria-label="选机分页">
      <span>共 {data.total} 台</span>
      <button className="icon-button" disabled={data.page <= 1} aria-label="上一页" onClick={() => setPage(data.page - 1)}><ChevronLeft size={16} /></button>
      <span>{data.page} / {Math.ceil(data.total / data.pageSize)}</span>
      <button className="icon-button" disabled={data.page * data.pageSize >= data.total} aria-label="下一页" onClick={() => setPage(data.page + 1)}><ChevronRight size={16} /></button>
    </nav>}
  </ActionDialog>;
}

function Batch({ value, selected, add, close, remember, scope }: PickerProps & { value: string; remember: (value: string) => void }) {
  const [text, setText] = useState(value);
  const terms = text.split(/[\n\r,，;；、\t]+/).map(value => value.trim()).filter(Boolean);
  const overflow = terms.length > 100;
  const path = terms.length && !overflow ? saleLookup("sn", terms, true, scope.endpoint) : null;
  const [ready, setReady] = useState(path);
  useEffect(() => {
    const timer = setTimeout(() => setReady(path), 220);
    return () => clearTimeout(timer);
  }, [path]);
  const { data, error, loading, retry } = useWorkspaceData<Lookup>(ready === path ? path : null);
  const selection = data && saleSelection(data, selected);
  const count = selection?.items.length ?? 0;
  function accept() {
    if (!selection || !count) return;
    const remaining = selection.rejected.map(row => row.value).join("\n");
    remember(remaining);
    add(selection.items);
    if (remaining) setText(remaining);
    else close();
  }
  return <ActionDialog title="批量添加设备" focusFirstField onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>返回录入</button>
    <button className="button button-primary work-action" disabled={!count} onClick={accept}>加入匹配的 {count} 台</button>
  </>}>
    <div className="desk-fields"><label className="desk-wide">序列号或设备编号
      <textarea rows={5} value={text} onChange={event => { setText(event.target.value); remember(event.target.value); }} placeholder="每行一台，可直接从表格粘贴" />
    </label></div>
    {overflow && <p className="sale-warning" role="alert">检测到 {terms.length} 项，每次最多 100 项，请分批粘贴。</p>}
    {loading && <p className="trade-scope" role="status">正在核对…</p>}
    {error && <p className="sale-warning" role="alert">{error} <button onClick={retry}>重新读取</button></p>}
    {selection && <>
      <h3 className="trade-scope" aria-live="polite">可加入 {count} 台 · 重复 {selection.duplicates} 项 · 待纠正 {selection.rejected.length} 项</h3>
      {selection.rejected.map(({ value, reason }, index) => <p className="sale-warning" key={index}>{value} · {reason}</p>)}
      {selection.items.map(item => <div className="trade-line" key={item.id}><span>{item.product}<small><DeviceNumbers sn={item.sn} code={item.itemNumber} /></small></span>{item.warehouseName}</div>)}
    </>}
  </ActionDialog>;
}

export function StockPicker({ selected, add, warehouses, suggestions, onPending, scope = saleScope }: Selection & {
  warehouses: SaleDesk["warehouses"]; suggestions?: Lookup; scope?: Scope; onPending: (count: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [batch, setBatch] = useState("");
  const [dialog, setDialog] = useState<"batch" | "picker">();
  const [notice, setNotice] = useState("");
  const [misses, setMisses] = useState<string[]>([]);
  const [ready, setReady] = useState("");
  const queue = useRef(Promise.resolve());
  const [pending, setPending] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const previousDialog = useRef(dialog);
  useLayoutEffect(() => {
    // The scan field stays inert until the picker has actually closed.
    if (previousDialog.current && !dialog) input.current?.focus({ preventScroll: true });
    previousDialog.current = dialog;
  }, [dialog]);
  useEffect(() => {
    const timer = setTimeout(() => setReady(query), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const params = new URLSearchParams({ lookup: "1", search: ready, limit: "5" });
  const showSuggestions = !query && !selected.length;
  const search = ready === query && (!!query || (showSuggestions && !suggestions));
  const { data: matches, error, retry } = useWorkspaceData<Lookup>(search ? lookupUrl(scope, params) : null);
  const data = showSuggestions && suggestions ? suggestions : matches;
  const candidates = data?.items.filter(item => !selected.includes(item.id)) ?? [];
  function close() {
    setDialog(undefined);
  }
  function append(items: SaleDevice[]) {
    add(items);
    setQuery("");
    setNotice("");
    if (dialog) close();
    else input.current?.focus({ preventScroll: true });
  }
  function openBatch(text: string) {
    setBatch([batch, text].filter(Boolean).join("\n"));
    setQuery("");
    setDialog("batch");
  }
  function quickAdd() {
    const term = query.trim();
    if (!term) return setDialog("picker");
    if (/[,，;；、]/.test(term)) return openBatch(term);
    setQuery("");
    setPending(count => count + 1);
    onPending(1);
    // A scanner may already be entering the next SN while this lookup runs.
    queue.current = queue.current.then(async () => {
      try {
        const result = await requestData<Lookup>(saleLookup("sn", [term], true, scope.endpoint));
        if (result.items.length === 1) {
          add(result.items);
          setNotice("");
          return;
        }
        const message = result.rejected[0]?.reason || "未精确匹配，可按型号查找";
        setMisses(previous => [...previous, term]);
        setNotice(`${term} · ${message}`);
      } catch (error) {
        setMisses(previous => [...previous, term]);
        setNotice(error instanceof Error ? error.message : "查找失败");
      } finally {
        setPending(count => count - 1);
        onPending(-1);
      }
    });
  }
  return <>
    <div className="sale-quick">
      <div className="sale-scan">
        <ScanLine size={19} aria-hidden />
        <input ref={input} aria-label="快速添加设备" placeholder="扫描 SN 或编号，输入型号查找" value={query}
          onPaste={event => {
            const text = event.clipboardData.getData("text").trim();
            if (!/[\n\t,，;；、]/.test(text)) return;
            event.preventDefault();
            openBatch(text);
          }}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) quickAdd(); }} />
        {query.trim() && <button onClick={quickAdd}>添加</button>}
      </div>
      <button className="work-tool" onClick={() => setDialog("batch")}><ClipboardList size={16} />{batch.trim() ? "继续批量录入" : "批量粘贴"}</button>
      <button className="desk-secondary" onClick={() => setDialog("picker")}><Plus size={16} />选择设备</button>
    </div>
    {pending > 0 && <p className="sale-undo" role="status">正在查找 {pending} 项…</p>}
    {misses.length > 0 && <div className="sale-undo" role="status">{notice}
      <button className="work-tool" onClick={() => { openBatch(misses.join("\n")); setMisses([]); }}>核对 {misses.length} 项</button>
      <button className="work-tool" onClick={() => { setQuery(misses.at(-1) || ""); setDialog("picker"); }}>模糊查找</button>
    </div>}
    {error && <p className="sale-warning" role="alert">{error} <button onClick={retry}>重新读取</button></p>}
    {data && <div className="sale-available">
      <div className="sale-pick-meta"><span>匹配{scope.label}设备 · {data.total} 台</span><button onClick={() => setDialog("picker")}>按仓库筛选并多选</button></div>
      {candidates.slice(0, 4).map(item => {
        const Icon = item.productType === "手机" ? Smartphone : item.productType === "平板电脑" ? Tablet : Laptop;
        return <button className="sale-choice-row" key={item.id} onClick={() => append([item])}>
          <Icon size={18} aria-hidden /><DeviceInfo item={item} /><span><Plus size={15} />加入</span>
        </button>;
      })}
    </div>}
    {dialog === "picker" && <Picker scope={scope} warehouses={warehouses} query={query} selected={selected} add={append} close={close} />}
    {dialog === "batch" && <Batch scope={scope} value={batch} selected={selected} add={add} close={close} remember={setBatch} />}
  </>;
}
