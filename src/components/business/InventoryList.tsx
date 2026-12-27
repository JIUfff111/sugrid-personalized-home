import { useSearchParams } from "next/navigation";
import { ArrowRight, ChartNoAxesCombined, ChevronLeft, ChevronRight, Columns3, FileDown, Settings2, X } from "lucide-react";
import { useRef, useState } from "react";
import { IntentLink } from "../original-home/IntentLink";
import type { Device } from "../original-home/inventory-totals";
import { updateInventoryFilters } from "./ListTools";
import { DeviceActions, DeviceProfile, ExportList, previewStatus, StatusDirectory } from "./DeviceActions";
import { ActionDialog, Choice } from "./WorkControls";
import { InventoryFilters, resetInventory } from "./InventoryFilters";
import { hasInventoryFilters, inventoryHref, inventoryScope, matchDevices, placeKeys, places, type Place } from "./inventory-view";
import { StockTable } from "./StockTable";
import { updateInventory, useInventoryPreview } from "./use-inventory-preview";
import { previewStore } from "./preview-store";

const primary: Place[] = ["current_stock", "all", "renting", "sold"];
const other = placeKeys.filter(key => !primary.includes(key));
const sizes = [20, 50, 100];
const pickedDevices = previewStore<string[]>([]);
function money(items: Device[]) {
  const cents = items.reduce((sum, item) => sum + Math.round(item.cost * 100), 0);
  return `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
}

function Places({ status, rows, select }: { status: Place; rows: Device[]; select: (key: Place) => void }) {
  const count = (key: Place) => key === "all" ? rows.length : rows.filter(row => row.destination === places[key]).length;
  const label = (key: Place) => `${places[key]} · ${count(key)}`;
  const options = other.filter(key => key !== "external" || status === key || count(key));
  return <div className="work-tabs stock-places" role="group" aria-label="设备去向" data-other={other.includes(status)}>
    {primary.map(key => <button type="button" key={key} aria-pressed={status === key} onClick={() => select(key)}>
      {key === "current_stock" ? "当前在库" : places[key]}<small>{count(key)}</small>
    </button>)}
    <Choice label="其他去向" options={options.map(label)} value={other.includes(status) ? label(status) : ""}
      placeholder="其他去向" onChange={value => select(options.find(key => label(key) === value)!)} />
  </div>;
}

export function InventoryList() {
  const params = new URLSearchParams(useSearchParams());
  const scope = inventoryScope(params);
  if (!params.has("status")) params.set("status", scope.status);
  const [panel, setPanel] = useState<"selection" | "export" | "status" | "settings">();
  const selection = pickedDevices.useSnapshot();
  const [feedback, setFeedback] = useState("");
  const table = useRef<HTMLDivElement>(null);
  const close = () => setPanel(undefined);
  const rows = useInventoryPreview();
  const results = matchDevices(rows, scope);
  const otherMatches = !results.length && scope.status !== "all" ? matchDevices(rows, { ...scope, status: "all" }).length : 0;
  const matchedCost = money(results);
  const scoped = rows.filter(row => !scope.active.warehouseId || scope.active.warehouseId === row.warehouse);
  const checked = rows.filter(row => selection.includes(row.code));
  const sortKey = params.get("order") || "date-desc";
  const sort = { key: sortKey.startsWith("cost") ? "cost" as const : "date" as const, ascending: sortKey.endsWith("asc") };
  results.sort((a, b) => {
    const difference = sort.key === "cost" ? a.cost - b.cost : a.inbound.date.localeCompare(b.inbound.date);
    return sort.ascending ? difference : -difference;
  });
  const size = sizes.find(value => value === Number(params.get("pageSize"))) || sizes[0];
  const pages = Math.ceil(results.length / size) || 1;
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.get("page"))) || 1));
  const visible = results.slice((page - 1) * size, page * size);
  const pageCodes = visible.map(row => row.code);
  const hidden = checked.filter(row => !pageCodes.includes(row.code)).length;
  const detail = params.get("inventoryId");

  function changePlace(status: Place) {
    window.history.replaceState(null, "", inventoryHref(new URLSearchParams(window.location.search), { status }));
  }
  function select(codes: string[], include: boolean) {
    setFeedback("");
    const current = pickedDevices.read();
    pickedDevices.publish(include ? Array.from(new Set([...current, ...codes])) : current.filter(code => !codes.includes(code)));
  }
  function turnPage(next: number) {
    updateInventoryFilters({ page: String(next) });
    table.current?.scrollIntoView({ block: "start" });
  }
  function applyStatus(items: Device[], action: string, data: FormData) {
    updateInventory(items.map(row => previewStatus(row, action, data)));
    select(items.map(row => row.code), false);
    setFeedback(`${items.length} 台已${action} · 演示数据`);
  }
  return <div ref={table} className="inventory-list">
    <div className="work-toolbar inventory-top">
      <Places rows={scoped} status={scope.status} select={changePlace} />
      <div className="inventory-tools">
        <IntentLink className="work-tool" href={inventoryHref(params, { analysis: true })}><ChartNoAxesCombined size={16} />库存分析</IntentLink>
        <button className="work-tool" disabled={!results.length && !checked.length} onClick={() => setPanel("export")}><FileDown size={16} />导出</button>
        <button className="work-tool" onClick={() => setPanel("status")}><Settings2 size={16} />状态管理</button>
        <button className="work-tool" onClick={() => setPanel("settings")}><Columns3 size={16} />表格设置</button>
      </div>
    </div>
    <InventoryFilters scope={scope} rows={rows} />
    {feedback && <div className="stock-feedback" role="status">{feedback}</div>}
    <div className="stock-bar">
      <div className="stock-result" aria-live="polite">
        <span>匹配 <strong>{results.length} 台</strong></span><span>采购成本 <strong>{matchedCost}</strong></span>
      </div>
      {!!checked.length && <div className="batch-tools">
        <button className="stock-picked" onClick={() => setPanel("selection")} aria-haspopup="dialog">
          <span aria-live="polite">已选 {checked.length} 台{hidden > 0 && ` · ${hidden} 台不在本页`}</span>
          <span className="stock-batch-label">批量操作</span><ChevronRight size={15} />
        </button>
        <button className="stock-clear" onClick={() => select(selection, false)}>清空选择</button>
        <DeviceActions batch items={checked} applyStatus={applyStatus} />
      </div>}
    </div>
    <StockTable rows={visible} selected={selection} onSelect={code => select([code], !selection.includes(code))}
      onSelectAll={include => select(pageCodes, include)} sort={sort} sortBy={key => updateInventoryFilters({ order: `${key}-${sort.key === key && !sort.ascending ? "asc" : "desc"}` })}
      settingsOpen={panel === "settings"} closeSettings={close}
      onOpen={row => window.history.pushState(null, "", inventoryHref(params, { inventoryId: row.code }))} />
    {!results.length && <div className="work-empty inventory-empty" role="status">
      <strong>没有符合条件的设备（{places[scope.status]}）</strong>
      {otherMatches > 0 && <button onClick={() => changePlace("all")}>查看其他去向的 {otherMatches} 台设备<ArrowRight size={15} /></button>}
      {hasInventoryFilters(scope) && <button onClick={resetInventory}>清除筛选</button>}
    </div>}
    <div className="stock-pages">
      <span>共 {results.length} 台<span className="stock-matched-cost"> · 采购成本 {matchedCost}</span></span>
      <Choice label="每页条数" value={`每页 ${size} 台`} options={sizes.map(value => `每页 ${value} 台`)} onChange={value => updateInventoryFilters({ pageSize: value.split(" ")[1] })} />
      <button className="icon-button" aria-label="上一页" disabled={page <= 1} onClick={() => turnPage(page - 1)}><ChevronLeft size={16} /></button>
      <span>{page} / {pages}</span>
      <button className="icon-button" aria-label="下一页" disabled={page >= pages} onClick={() => turnPage(page + 1)}><ChevronRight size={16} /></button>
    </div>
    {detail && <DeviceProfile item={rows.find(row => row.code === detail)} applyStatus={applyStatus} close={() => window.history.replaceState(null, "", inventoryHref(params))} />}
    {panel === "export" && <ExportList rows={results} selected={checked} close={close} />}
    {panel === "status" && <StatusDirectory close={close} />}
    {panel === "selection" && <ActionDialog title={`已选设备 · ${checked.length} 台`} onClose={close} footer={<>
      <button className="desk-secondary" onClick={() => { select(selection, false); close(); }}>清空选择</button>
      <button className="button button-primary work-action" onClick={close}>返回清单</button>
    </>}>
      <div className="stock-selection-actions">
        <DeviceActions batch items={checked} onExport={() => setPanel("export")}
          applyStatus={(items, action, data) => { applyStatus(items, action, data); close(); }} />
      </div>
      {checked.map(row => <div className="stock-selection-line" key={row.code}>
        <span>{row.model}<small>{row.code} · {row.sn}</small></span><span>{row.warehouse}<small>{row.reservation || row.customStatusId || row.destination}</small></span>
        <button className="icon-button" aria-label={`移除 ${row.code}`} onClick={() => { select([row.code], false); if (checked.length === 1) close(); }}><X size={15} /></button>
      </div>)}
    </ActionDialog>}
  </div>;
}
