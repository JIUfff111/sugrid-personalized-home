import { useMemo, useState } from "react";
import { usePageRoute } from "../original-home/page-route";
import { ChevronRight, FileDown, RotateCcw } from "lucide-react";
import { IntentLink } from "../original-home/IntentLink";
import { DateField } from "./DateField";
import { validDate } from "./business-time";
import { DeviceProfile, machineEvents } from "./DeviceActions";
import { inventoryHref, scanTokens } from "./inventory-view";
import { ListSearch, updateInventoryFilters } from "./ListTools";
import { useInventoryPreview } from "./use-inventory-preview";
import { ActionDialog, Choice } from "./WorkControls";

function dateError(from: string, to: string) {
  for (const date of [from, to]) {
    if (date && !validDate(date)) {
      return "请填写有效的流转日期，例如 2026-12-01";
    }
  }
  return from && to && from > to ? "开始日期应早于或等于结束日期" : "";
}

export function InventoryMovements({ warehouse }: { warehouse: string }) {
  const { params } = usePageRoute();
  const archives = useInventoryPreview();
  const events = useMemo(() => archives.flatMap(machineEvents).sort((a, b) => b.time.localeCompare(a.time)), [archives]);
  const actions = ["全部流转类型", ...new Set(events.map(event => event.action))];
  const actors = ["全部经办人", ...new Set(events.map(event => event.actor))];
  const [exporting, setExporting] = useState(false);
  const selected = params.get("inventoryId");
  const serials = scanTokens(params.getAll("sn").join("\n"));
  const search = params.get("search") || "";
  const term = search.trim().toLowerCase();
  const movementType = params.get("movementType");
  const actor = params.get("actor");
  const from = params.get("dateFrom") || "";
  const to = params.get("dateTo") || "";
  const error = dateError(from, to);
  const rows = error ? [] : events.filter(event => {
    const { time, item, location, reference } = event;
    const date = time.slice(0, 10);
    if ((from && date < from) || (to && date > to)) return false;
    if ((movementType && event.action !== movementType) || (actor && event.actor !== actor)) return false;
    if (warehouse && !location.includes(warehouse) && !reference.includes(warehouse)) return false;
    if (serials.length) return serials.includes(item.sn.toUpperCase()) || serials.includes(item.code.toUpperCase());
    return !term || [item.sn, item.code, item.model, reference].some(value => value.toLowerCase().includes(term));
  });
  const count = new Set(rows.map(row => row.item.code)).size;
  const query = serials.length ? serials.join(", ") : search;
  function reset() {
    updateInventoryFilters({ search: "", sn: [], actor: "", dateFrom: "", dateTo: "", movementType: "" });
  }
  return <>
    <div className="work-toolbar movement-tools">
      <ListSearch value={query} placeholder="搜索设备编号、型号、SN 或单号" pasteBatch={text => updateInventoryFilters({ search: "", sn: scanTokens(text) })} change={value => {
        const tokens = scanTokens(value);
        updateInventoryFilters(tokens.length > 1 ? { search: "", sn: tokens } : { search: value, sn: [] });
      }} />
      <Choice label="流转类型" options={actions} value={movementType || actions[0]}
        onChange={value => updateInventoryFilters({ movementType: value === actions[0] ? "" : value })} />
      <Choice label="经办人" options={actors} value={actor || actors[0]}
        onChange={value => updateInventoryFilters({ actor: value === actors[0] ? "" : value })} />
      <button type="button" className="work-tool" disabled={!rows.length} onClick={() => setExporting(true)}><FileDown size={16} />导出 CSV</button>
    </div>
    <div className="movement-range desk-fields">
      <DateField label="流转开始日期" value={from} onChange={dateFrom => updateInventoryFilters({ dateFrom })} />
      <span>至</span>
      <DateField label="流转结束日期" value={to} onChange={dateTo => updateInventoryFilters({ dateTo })} />
      <button type="button" className="work-tool" onClick={reset}><RotateCcw size={14} />重置</button>
      {!error && <span className="desk-note" role="status">{rows.length} 条流转 · {count} 台设备</span>}
    </div>
    {error ? <p className="work-empty" role="alert">{error}</p> : !rows.length ? <div className="work-empty" role="status">
      暂无匹配的流转记录<button type="button" onClick={reset}>清空筛选</button>
    </div> : <table className="work-table movement-table">
      <thead><tr><th scope="col">设备 / SN</th><th scope="col">流转类型 / 凭据</th>
        <th scope="col" className="movement-path">涉及仓 / 去向</th><th scope="col" className="movement-actor">经办人</th>
        <th scope="col" className="movement-time">发生时间</th><th scope="col" className="movement-open"><span className="sr-only">设备履历</span></th>
      </tr></thead>
      <tbody>{rows.map(({ item, time, action, location, actor, reference }, index) => <tr key={`${item.code}-${time}-${action}-${index}`} data-selected={item.code === selected}>
        <td><IntentLink className="desk-item" scroll={false} href={inventoryHref(params, { history: true, inventoryId: item.code })}>
          {item.model}<small>{item.code} · {item.sn}</small><span className="sr-only">查看设备履历</span>
        </IntentLink><small className="movement-compact">{location}</small></td>
        <td>{action}<small>{reference}</small><small className="movement-compact">{time} · {actor}</small></td>
        <td className="movement-path">{location}</td><td className="movement-actor">{actor}</td>
        <td className="movement-time">{time.slice(0, 10)}<small>{time.slice(11)}</small></td>
        <td className="movement-open"><ChevronRight size={15} aria-hidden /></td>
      </tr>)}</tbody>
    </table>}
    {selected && <DeviceProfile item={archives.find(item => item.code === selected)}
      close={() => window.history.replaceState(null, "", inventoryHref(params, { history: true }))} />}
    {exporting && <ActionDialog title="核对 CSV 导出范围" onClose={() => setExporting(false)}
      footer={<button type="button" className="desk-secondary" onClick={() => setExporting(false)}>结束预览</button>}>
      <div className="desk-caption"><strong>{rows.length} 条流转记录</strong><small>共涉及 {count} 台设备</small></div>
      <dl className="desk-summary">
        <div><dt>涉及仓</dt><dd>{warehouse || "全部仓库"}</dd></div>
        <div><dt>设备或凭据</dt><dd>{query || "全部匹配"}</dd></div>
        <div><dt>流转类型</dt><dd>{movementType || actions[0]}</dd></div>
        <div><dt>经办人</dt><dd>{actor || actors[0]}</dd></div>
        <div className="desk-wide"><dt>发生日期</dt><dd>{from || "不限起始"} 至 {to || "不限结束"}</dd></div>
        <div className="desk-wide"><dt>CSV 字段</dt><dd>发生时间、设备编号、型号、SN、流转类型、关联凭据、涉及仓及去向、经办人</dd></div>
      </dl>
      <p className="desk-note">按每次流转导出一行，同一设备可有多条记录。</p>
    </ActionDialog>}
  </>;
}
