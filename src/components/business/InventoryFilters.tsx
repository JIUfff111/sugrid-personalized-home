import { useState } from "react";
import { ListFilter, ScanLine, X } from "lucide-react";
import { archives, warehouseOptions, type Device } from "../original-home/inventory-totals";
import { ActionDialog, Choice } from "./WorkControls";
import { DateField } from "./DateField";
import { validDate } from "./business-time";
import { ListSearch, updateInventoryFilters } from "./ListTools";
import { conditions, fields, lookupBatch, matchDevices, scanLines, type Field, type InventoryScope } from "./inventory-view";

const categories = Array.from(new Set(archives.map(row => row.type)));
const customStatuses = Array.from(new Set(archives.map(row => row.customStatusId).filter(Boolean)));
const extraFields = ["cpu", "ram", "storage", "gpu", "screen", "color", "snContains", "itemNumberContains", "remarks"] as const;
const clearConditions = Object.fromEntries(fields.map(key => [key, ""])) as Record<Field, string>;
const labels = { "1": "触屏", "0": "非触屏" };
const touchLabel = (value: string) => labels[value as keyof typeof labels] || "";

export function resetInventory() {
  updateInventoryFilters({ ...clearConditions, sn: [], search: "", business: "", configSearch: "", customStatusId: [] });
}

type InventoryProps = { scope: InventoryScope; rows: Device[] };

function Conditions({ scope, rows, close }: InventoryProps & { close: () => void }) {
  const [draft, setDraft] = useState(scope.active);
  const [custom, setCustom] = useState(scope.custom);
  const brands = Array.from(new Set(rows.map(row => row.brand).filter(Boolean)));
  const models = Array.from(new Set(rows.filter(row => (!draft.brand || row.brand === draft.brand)
    && (!draft.warehouseId || draft.warehouseId === row.warehouse) && (!draft.productType || draft.productType === row.type)).map(row => row.model)));
  const dates = [draft.inboundFrom, draft.inboundTo].filter(Boolean);
  const invalidDate = dates.some(date => !validDate(date));
  const error = invalidDate ? "请填写有效日期，例如 2026-12-01" : dates.length === 2 && dates[0] > dates[1] ? "起始日期应早于或等于结束日期" : "";
  const count = matchDevices(rows, { ...scope, active: draft, custom }).length;
  function select(key: Field, options: string[], resetModel = false) {
    const none = `全部${conditions[key]}`;
    return <label>{conditions[key]}<Choice label={conditions[key]} options={[none, ...options]} value={draft[key] || none}
      onChange={option => setDraft({ ...draft, ...(resetModel ? { model: "" } : {}), [key]: option === none ? "" : option })} /></label>;
  }
  return <ActionDialog title="组合筛选" wide onClose={close} footer={<>
    {error && <span className="stock-warning" role="alert">{error}</span>}
    <button className="work-tool" onClick={() => { setDraft(clearConditions); setCustom([]); }}>重置条件</button>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={!!error} onClick={() => {
      updateInventoryFilters({ ...draft, customStatusId: custom });
      close();
    }}>应用筛选 · {count} 台</button>
  </>}>
    <div className="desk-fields inventory-filters">
      {select("warehouseId", warehouseOptions, true)}{select("productType", categories, true)}
      {select("brand", brands, true)}{select("model", models)}
      <label>首次入库起<DateField label="首次入库起" value={draft.inboundFrom} onChange={inboundFrom => setDraft({ ...draft, inboundFrom })} /></label>
      <label>首次入库止<DateField label="首次入库止" value={draft.inboundTo} onChange={inboundTo => setDraft({ ...draft, inboundTo })} /></label>
      <label>触屏<Choice label="触屏" options={["不限", "触屏", "非触屏"]} value={touchLabel(draft.touchScreen) || "不限"}
        onChange={value => setDraft({ ...draft, touchScreen: value === "不限" ? "" : value === "触屏" ? "1" : "0" })} /></label>
      {extraFields.map(key => <label key={key}>{conditions[key]}<input placeholder="不限" value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
    </div>
    <fieldset className="inventory-checks"><legend>自定义状态 · 可多选</legend>
      {customStatuses.map(name => <label key={name}><input className="desk-check" type="checkbox" checked={custom.includes(name)}
        onChange={event => setCustom(event.target.checked ? [...custom, name] : custom.filter(key => key !== name))} />{name}</label>)}
    </fieldset>
  </ActionDialog>;
}

function SerialLookup({ scope, rows, initial, close, apply }: InventoryProps & {
  initial: string; close: () => void; apply: (serials: string[], missing: string[]) => void;
}) {
  const [text, setText] = useState(initial);
  const { count, serials, missing, duplicates } = lookupBatch(rows, text, scope.active.warehouseId);
  const [append, setAppend] = useState(!!scope.serials.length && initial !== scope.serials.join("\n"));
  const next = append ? Array.from(new Set([...scope.serials, ...serials])) : serials;
  const matched = matchDevices(rows, { ...scope, serials: next, search: "" });
  return <ActionDialog title="批量查机" onClose={close} footer={<>
    <button className="desk-secondary" onClick={close}>取消</button>
    <button className="button button-primary work-action" disabled={!serials.length || next.length > 100}
      onClick={() => apply(next, missing)}>查看匹配 · {serials.length ? matched.length : 0} 台</button>
  </>}>
    <div className="desk-fields"><label className="desk-wide">序列号或设备编号<textarea autoFocus rows={6} value={text}
      placeholder="逐行扫描，或从表格粘贴，最多 100 条" onChange={event => setText(event.target.value)} /></label></div>
    {!!scope.serials.length && <label className="stock-append"><input className="desk-check" type="checkbox" checked={append} onChange={event => setAppend(event.target.checked)} />追加至上次查询的 {scope.serials.length} 条</label>}
    <p className="desk-note" role="status">输入 {count} 条 · 重复 {duplicates} 条 · 当前仓命中 {serials.length} 台</p>
    {count > 100 || next.length > 100 ? <p role="alert" className="stock-warning">{count > 100 ? "单次输入" : "累计查询"}超过 100 条，请分批查找。</p> : !!missing.length &&
      <p className="stock-warning">当前仓未找到 {missing.slice(0, 5).join("、")}{missing.length > 5 && `，另有 ${missing.length - 5} 条`}</p>}
  </ActionDialog>;
}

export function InventoryFilters({ scope, rows }: InventoryProps) {
  const [panel, setPanel] = useState<"filter" | "serial">();
  const [unmatched, setUnmatched] = useState("");
  const [initial, setInitial] = useState("");
  function openBatch(text: string) {
    setInitial(text);
    setPanel("serial");
  }
  const close = () => setPanel(undefined);
  const { active, serials, custom } = scope;
  const applied = fields.filter(key => active[key]);
  const count = applied.length + custom.length;
  const allTypes = "全部类型";
  return <>
    <div className="inventory-lookup">
      <div className="serial-search">
        <ListSearch placeholder="查 SN 或设备编号" value={scope.search} pasteBatch={openBatch} change={search => {
          if (scanLines(search).length > 1) return openBatch(search);
          setUnmatched("");
          updateInventoryFilters({ search, sn: [] });
        }} />
        <button aria-label="批量查机" title="批量查机" onClick={() => openBatch(unmatched || scope.search)}><ScanLine size={18} /></button>
      </div>
      <ListSearch placeholder="型号、配置、供应商或单号" value={scope.config} change={configSearch => updateInventoryFilters({ configSearch })} />
      <Choice label="设备类型" value={active.productType || allTypes} options={[allTypes, ...categories]}
        onChange={option => updateInventoryFilters({ productType: option === allTypes ? "" : option, model: "" })} />
      <button className="desk-secondary" onClick={() => setPanel("filter")}><ListFilter size={16} />组合筛选{count > 0 && ` (${count})`}</button>
    </div>
    {!!(count || serials.length || scope.search || scope.config || scope.business) && <div className="inventory-chips">
      {applied.map(key => <button key={key} onClick={() => updateInventoryFilters({ [key]: "" })}>
        {conditions[key]} · {key === "touchScreen" ? touchLabel(active[key]) : active[key]}<X size={13} /></button>)}
      {custom.map(name => <button key={name} onClick={() => updateInventoryFilters({ customStatusId: custom.filter(key => key !== name) })}>{name}<X size={13} /></button>)}
      {!!serials.length && <><button onClick={() => openBatch(serials.join("\n"))}>精确查找 {serials.length} 条</button>
        {unmatched && <button className="stock-warning" onClick={() => openBatch(unmatched)}>修正未命中 {scanLines(unmatched).length} 条</button>}
        <button onClick={() => { setUnmatched(""); updateInventoryFilters({ sn: [] }); }}>清除查机<X size={13} /></button></>}
      <button onClick={() => { setUnmatched(""); resetInventory(); }}>清除筛选</button>
    </div>}
    {panel === "filter" && <Conditions scope={scope} rows={rows} close={close} />}
    {panel === "serial" && <SerialLookup scope={scope} rows={rows} initial={initial} close={close} apply={(sn, missing) => {
      updateInventoryFilters({ sn, search: "" });
      setUnmatched(missing.join("\n"));
      close();
    }} />}
  </>;
}
