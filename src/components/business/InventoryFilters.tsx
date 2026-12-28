import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CircleAlert, RotateCcw, ScanLine, SlidersHorizontal, X } from "lucide-react";
import type { InventoryData } from "@/modules/inventory/read";
import { useWarehouses, useWorkspaceData } from "../original-home/use-workspace-data";
import { ActionDialog, Choice } from "./WorkControls";
import { DateField } from "./DateField";
import { validDate } from "./business-time";
import { ListSearch, updateInventoryFilters } from "./ListTools";
import {
  batchRequest, businessLabels, conditions, fields, inventoryRequest, lookupBatch, mergeSerials, places, scanLines,
  type Field, type InventoryScope,
} from "./inventory-view";

const categories = ["笔记本电脑", "平板电脑", "手机", "显卡"];
const specifications = ["cpu", "ram", "storage", "gpu", "screen", "color"] as const;
const clearConditions = Object.fromEntries(fields.map(key => [key, ""])) as Record<Field, string>;
const labels = { "1": "触屏", "0": "非触屏" };
const touchLabel = (value: string) => labels[value as keyof typeof labels] || "";

export function resetInventory() {
  updateInventoryFilters({ ...clearConditions, sn: [], search: "", business: "", configSearch: "", customStatusId: [] });
}

type InventoryProps = { scope: InventoryScope; filters: InventoryData["filters"] };

function usePreview(path: string | null) {
  const [ready, setReady] = useState(path);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(path), 200);
    return () => window.clearTimeout(timer);
  }, [path]);
  const result = useWorkspaceData<InventoryData>(path === ready ? ready : null);
  return { ...result, loading: result.loading || (!!path && ready !== path) };
}

function scopeSummary(scope: InventoryScope) {
  const place = scope.status === "all" ? "全部档案" : places[scope.status];
  const business = scope.business && (businessLabels[scope.business] || scope.business);
  const machine = scope.serials.length ? `精确查找 ${scope.serials.length} 条` : scope.search;
  return [place, machine, scope.config, business].filter(Boolean).join(" · ");
}

function Conditions({ scope, filters, close }: InventoryProps & { close: () => void }) {
  const formId = useId();
  const [draft, setDraft] = useState(scope.active);
  const [custom, setCustom] = useState(scope.custom);
  const warehouses = useWarehouses();
  const warehouseOptions = warehouses.map(row => ({
    id: row.id,
    label: row.name === "全部仓库" || warehouses.some(other => other.id !== row.id && other.name === row.name)
      ? `${row.name} · ${row.code}` : row.name,
  }));
  const warehouse = warehouseOptions.find(row => row.id === draft.warehouseId);
  const brands = Array.from(new Set(filters.models.map(row => row.brand).filter(Boolean)));
  const models = Array.from(new Set(filters.models.filter(row => (!draft.brand || row.brand === draft.brand)
    && (!draft.warehouseId || draft.warehouseId === row.warehouseId) && (!draft.productType || draft.productType === row.productType)).map(row => row.model)));
  const dates = [draft.inboundFrom, draft.inboundTo].filter(Boolean);
  const invalidDate = dates.some(date => !validDate(date));
  const error = invalidDate ? "请填写有效日期，例如 2026-12-01" : dates.length === 2 && dates[0] > dates[1] ? "起始日期应早于或等于结束日期" : "";
  const preview = usePreview(error ? null : inventoryRequest({ ...scope, active: draft, custom }));
  function input(key: Field) {
    return <label key={key}>{conditions[key]}<input placeholder="不限" value={draft[key]}
      onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>;
  }
  function select(key: Field, options: string[], resetModel = false) {
    const none = `全部${conditions[key]}`;
    return <label>{conditions[key]}<Choice label={conditions[key]} options={[none, ...options]} value={draft[key] || none}
      onChange={option => {
        const value = option === none ? "" : option;
        if (value !== draft[key]) setDraft({ ...draft, ...(resetModel ? { model: "" } : {}), [key]: value });
      }} /></label>;
  }
  return <ActionDialog title="组合筛选" wide onClose={close} footer={<>
    <button className="work-tool inventory-reset" onClick={() => { setDraft(clearConditions); setCustom([]); }}><RotateCcw size={14} />重置条件</button>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" form={formId} type="submit" disabled={!!error}>
      应用筛选{preview.data && <span aria-live="polite"> · {preview.data.total} 台</span>}
    </button>
  </>}>
    <form className="inventory-filters" id={formId} autoComplete="off" onSubmit={event => {
      event.preventDefault();
      if (error) return;
      updateInventoryFilters({ ...draft, customStatusId: custom });
      close();
    }}>
      <section>
        <h3>设备范围<small>{scopeSummary(scope)}</small></h3>
        <div className="desk-fields">
          <label>仓库<Choice label="仓库" options={["全部仓库", ...warehouseOptions.map(row => row.label)]}
            value={warehouse?.label || (draft.warehouseId ? "仓库不可用" : "全部仓库")} onChange={option => {
              const warehouseId = warehouseOptions.find(row => row.label === option)?.id || "";
              if (warehouseId !== draft.warehouseId) setDraft({ ...draft, warehouseId, model: "" });
            }} /></label>
          {select("productType", categories, true)}
          {select("brand", brands, true)}{select("model", models)}
        </div>
        {filters.customStatuses.length > 0 && <div className="inventory-checks" role="group" aria-label="自定义状态，可多选">
          <span>自定义状态</span>
          {filters.customStatuses.map(({ id, name }) => <label key={id}><input className="desk-check" type="checkbox" checked={custom.includes(id)}
            onChange={event => setCustom(event.target.checked ? [...custom, id] : custom.filter(key => key !== id))} />{name}</label>)}
        </div>}
      </section>
      <section>
        <h3>入库与编号</h3>
        <div className="desk-fields">
          <label>首次入库起<DateField label="首次入库起" value={draft.inboundFrom} onChange={inboundFrom => setDraft({ ...draft, inboundFrom })} /></label>
          <label>首次入库止<DateField label="首次入库止" value={draft.inboundTo} onChange={inboundTo => setDraft({ ...draft, inboundTo })} /></label>
          {input("snContains")}{input("itemNumberContains")}
        </div>
        {error && <p className="stock-warning" role="alert">{error}</p>}
        {preview.error && <p className="stock-warning" role="alert">预览失败，{preview.error}<button type="button" onClick={preview.retry}>重试</button></p>}
      </section>
      <section>
        <h3>配置与备注</h3>
        <div className="desk-fields">
          {specifications.map(input)}
          <label>触屏<Choice label="触屏" options={["不限", "触屏", "非触屏"]} value={touchLabel(draft.touchScreen) || "不限"}
            onChange={value => setDraft({ ...draft, touchScreen: value === "不限" ? "" : value === "触屏" ? "1" : "0" })} /></label>
          {input("remarks")}
        </div>
      </section>
    </form>
  </ActionDialog>;
}

function SerialLookup({ scope, initial, close, apply }: {
  scope: InventoryScope;
  initial: string; close: () => void; apply: (serials: string[], missing: string[]) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  const lookup = usePreview(batchRequest(text, scope.active.warehouseId));
  const rows = lookup.data?.items ?? [];
  const { count, serials, missing, duplicates } = lookupBatch(rows, text, scope.active.warehouseId);
  const [append, setAppend] = useState(!!scope.serials.length && initial !== scope.serials.join("\n"));
  const next = append ? mergeSerials(rows, scope.serials, serials) : serials;
  const limit = count > 100 ? "单次输入" : next.length > 100 ? "累计查询" : "";
  const canApply = serials.length > 0 && !limit;
  const query = { ...scope, serials: next, search: "" };
  const preview = usePreview(canApply ? inventoryRequest(query) : null);
  const matched = preview.data?.total;
  const aliases = count - duplicates - missing.length - serials.length;
  const warehouses = useWarehouses();
  const warehouse = warehouses.find(row => row.id === scope.active.warehouseId)?.name || "全部仓库";

  useLayoutEffect(() => {
    const input = field.current!;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  return <ActionDialog title="批量查机" onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={!canApply || matched === undefined}
      onClick={() => apply(next, missing)}>查看匹配{matched !== undefined && ` · ${matched} 台`}</button>
  </>}>
    <div className="stock-scan">
      <div className="desk-fields"><label className="desk-wide">
        <span>序列号或设备编号<small>{count} / 100</small></span>
        <textarea ref={field} spellCheck={false} rows={5} value={text} aria-label="序列号或设备编号"
          placeholder="逐行扫码或粘贴，支持逗号、分号和换行" onChange={event => setText(event.target.value)} />
      </label></div>
      {!!scope.serials.length && <label className="stock-append"><input className="desk-check" type="checkbox" checked={append} onChange={event => setAppend(event.target.checked)} />追加至上次查询的 {scope.serials.length} 条</label>}
      {limit ? <p role="alert" className="stock-warning">{limit}超过 100 条，请分批查找。</p>
      : lookup.loading ? <p role="status">正在核对设备…</p>
      : lookup.error || preview.error ? <p role="alert" className="stock-warning">{lookup.error || preview.error}
          <button type="button" className="work-tool" onClick={lookup.error ? lookup.retry : preview.retry}>重试</button></p>
      : <>
        <div className="scan-totals" role="status">
          <span>{warehouse}命中 <strong>{serials.length} 台</strong></span>
          {duplicates > 0 && <span>重复 {duplicates} 条</span>}
          {aliases > 0 && <span>同机合并 {aliases} 条</span>}
          {missing.length > 0 && <span className="stock-warning">未命中 {missing.length} 条</span>}
        </div>
        {missing.length > 0 && <p className="stock-warning"><CircleAlert size={15} />
          <span>{warehouse}未找到 {missing.slice(0, 5).join("、")}{missing.length > 5 && `，另有 ${missing.length - 5} 条`}</span>
        </p>}
        {matched !== undefined && matched < next.length && <p className="desk-note">{next.length} 台中有 {next.length - matched} 台不符合当前清单条件（{scopeSummary({ ...query, serials: [] })}）。</p>}
      </>}
    </div>
  </ActionDialog>;
}

export function InventoryFilters({ scope, filters }: InventoryProps) {
  const warehouses = useWarehouses();
  const [panel, setPanel] = useState<"filter" | { initial: string }>();
  const [unmatched, setUnmatched] = useState<string[]>([]);
  function openBatch(text: string) {
    setPanel({ initial: text });
  }
  const close = () => setPanel(undefined);
  const { active, serials, custom } = scope;
  const display = { ...active, warehouseId: warehouses.find(row => row.id === active.warehouseId)?.name || "仓库不可用" };
  const exact = serials.length > 0;
  const applied = fields.filter(key => active[key]);
  const count = applied.length + custom.length;
  const allTypes = "全部类型";
  const showConditions = count > 0 || scope.business || (exact && unmatched.length) || ((exact || scope.search) && scope.config);
  return <>
    <div className="inventory-lookup" role="group" aria-label="查询库存">
      <div className="serial-search">
        {exact ? <div className="serial-exact">
          <button onClick={() => openBatch(serials.join("\n"))} aria-haspopup="dialog">精确查找 {serials.length} 条</button>
          <button aria-label="清除查机" onClick={() => { setUnmatched([]); updateInventoryFilters({ sn: [], search: "" }); }}><X size={15} /></button>
        </div> : <ListSearch placeholder="SN 或设备编号" clearLabel="清空 SN 或设备编号" value={scope.search} pasteBatch={openBatch} change={search => {
          if (scanLines(search).length > 1) return openBatch(search);
          updateInventoryFilters({ search, sn: [] });
        }} />}
        <button className="serial-batch" aria-label="批量查机" aria-haspopup="dialog" title="批量查机"
          onClick={() => openBatch(exact ? unmatched.join("\n") : scope.search)}><ScanLine size={17} /><span>批量<span>查机</span></span></button>
      </div>
      <ListSearch placeholder="型号、配置、供应商或单号" clearLabel="清空关键词" value={scope.config} change={configSearch => updateInventoryFilters({ configSearch })} />
      <Choice label="设备类型" value={active.productType || allTypes} options={[allTypes, ...categories]}
        onChange={option => {
          const productType = option === allTypes ? "" : option;
          if (productType !== active.productType) updateInventoryFilters({ productType, model: "" });
        }} />
      <button className="desk-secondary filter-trigger" data-applied={count > 0} aria-haspopup="dialog" onClick={() => setPanel("filter")}>
        <SlidersHorizontal size={16} />组合筛选{count > 0 && <strong>{count}</strong>}
      </button>
    </div>
    {!!showConditions && <div className="inventory-chips" role="group" aria-label="已应用条件">
      {exact && !!unmatched.length && <button className="stock-warning" onClick={() => openBatch(unmatched.join("\n"))}><CircleAlert size={14} />修正未命中 {unmatched.length} 条</button>}
      {applied.map(key => <button key={key} aria-label={`移除${conditions[key]} ${display[key]}`} onClick={() => updateInventoryFilters({ [key]: "" })}>
        {key === "touchScreen" ? touchLabel(active[key]) : <><span>{conditions[key]}</span>{display[key]}</>}<X size={13} /></button>)}
      {custom.map(id => {
        const name = filters.customStatuses.find(row => row.id === id)?.name || "自定义状态";
        return <button key={id} aria-label={`移除状态 ${name}`} onClick={() => updateInventoryFilters({ customStatusId: custom.filter(key => key !== id) })}>{name}<X size={13} /></button>;
      })}
      {scope.business && <button onClick={() => updateInventoryFilters({ business: "" })}>{businessLabels[scope.business] || scope.business}<X size={13} /></button>}
      <button onClick={resetInventory}><RotateCcw size={13} />清除筛选</button>
    </div>}
    {panel === "filter" && <Conditions scope={scope} filters={filters} close={close} />}
    {typeof panel === "object" && <SerialLookup scope={scope} initial={panel.initial} close={close} apply={(sn, missing) => {
      updateInventoryFilters({ sn, search: "" });
      setUnmatched(missing);
      close();
    }} />}
  </>;
}
