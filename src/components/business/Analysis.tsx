import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, CircuitBoard, FileDown, Laptop, Smartphone, Tablet } from "lucide-react";
import type { AnalysisData } from "@/modules/inventory/analysis";
import { dimensions, reportDimension } from "@/modules/inventory/report-scope";
import { usePageRoute } from "../original-home/page-route";
import { useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { IntentLink } from "../original-home/IntentLink";
import { useWarehouses, useWorkspaceData } from "../original-home/use-workspace-data";
import { InventoryExport } from "./InventoryExport";
import { RequestState } from "./InventoryRequest";
import { businessLabels, conditions, fields, inventoryHref, inventoryScope, reportParams, places, type InventoryScope } from "./inventory-view";
import { ListPages, updateInventoryFilters } from "./ListTools";
import { money } from "./sale-entry";
import { Choice } from "./WorkControls";

const icons: Record<string, typeof Laptop> = { 手机: Smartphone, 平板电脑: Tablet, 显卡: CircuitBoard };

function scopeLabels(scope: InventoryScope, statuses: string[]) {
  const labels = fields.filter(key => key !== "warehouseId" && scope.active[key]).map(key => {
    const value = scope.active[key];
    if (key === "touchScreen") return value === "1" ? "触屏" : "非触屏";
    return `${conditions[key]} ${value}`;
  });
  if (scope.business) labels.push(businessLabels[scope.business] || scope.business);
  if (scope.serials.length) labels.push(`精确查找 ${scope.serials.length} 条`);
  return [...labels, ...statuses, scope.search, scope.config].filter(Boolean).join(" · ");
}

export function Analysis() {
  const { params } = usePageRoute();
  const { state } = useWorkPages();
  const warehouses = useWarehouses();
  const scope = inventoryScope(params);
  const warehouse = warehouses.find(site => site.id === scope.active.warehouseId)?.name || "全部仓库";
  const back = state.pages.find(page => page.id === "inventory")?.href || inventoryHref(params);
  const [exporting, setExporting] = useState(false);
  const detailPanel = useRef<HTMLElement>(null);
  const scrollToDetails = useRef(false);
  const dimension = reportDimension(params.get("dimension"));
  const metric = params.get("metric") === "按成本" ? "按成本" : "按台数";
  const byCost = metric === "按成本";
  const selected = params.get("group") || "";
  const query = reportParams(scope, params);
  query.set("dimension", dimension);
  query.set("metric", metric);
  if (selected) query.set("group", selected);
  const { data, error, retry } = useWorkspaceData<AnalysisData>(`/api/inventory/analysis?${query}&page=${encodeURIComponent(params.get("reportPage") || "1")}`);
  const total = data?.groups.reduce((sum, group) => sum + (byCost ? group.cost : group.count), 0) ?? 0;
  const details = data?.details;
  const summary = data?.summary;
  const title = `${warehouse} · ${places[scope.status]}`;
  useLayoutEffect(() => {
    if (!data || !scrollToDetails.current) return;
    scrollToDetails.current = false;
    detailPanel.current?.scrollIntoView({ block: "start" });
  }, [data]);
  function select(key: string) {
    scrollToDetails.current = !!key && key !== selected && window.matchMedia("(max-width: 760px)").matches;
    updateInventoryFilters({ group: key === selected ? "" : key });
  }
  return <>
    <div className="work-toolbar analysis-top report-tools">
      <div className="work-tabs" role="group" aria-label="分析维度">
        {dimensions.map(key => <button key={key} aria-pressed={key === dimension}
          onClick={() => updateInventoryFilters({ dimension: key })}>{key}</button>)}
      </div>
      <div className="report-dimension"><Choice label="分析维度" options={dimensions} value={dimension}
        onChange={dimension => updateInventoryFilters({ dimension })} /></div>
      <Choice label="分析排序" options={["按台数", "按成本"]} value={metric} onChange={metric => updateInventoryFilters({ metric })} />
      <IntentLink className="work-tool" href={back}><ArrowLeft size={16} />返回清单</IntentLink>
    </div>
    {!data || !details || !summary ? <RequestState error={error} retry={retry} /> : <>
      <div className="analysis-scope report-scope">
        <div><h2 className="desk-lead">{title}</h2><p className="desk-note">{scopeLabels(scope, data.selectedStatuses) || `截至 ${data.today}`}</p></div>
        <dl><div><dt>匹配台数</dt><dd>{summary.count} 台</dd></div><div><dt>采购成本</dt><dd>{money(summary.cost)}</dd></div>
          <div><dt>平均单价</dt><dd>{summary.average === null ? "—" : money(summary.average)}</dd></div></dl>
      </div>
      <div className="report-attention" role="group" aria-label="当前范围需关注的设备">
        {data.alerts.map(group => <button key={group.key} aria-pressed={selected === group.key} disabled={!group.count && selected !== group.key}
          onClick={() => select(group.key)}>{group.label}<strong>{group.count}</strong></button>)}
      </div>
      {!summary.count ? <p className="work-empty">当前范围没有匹配的设备</p> : <div className="analysis-body report-body">
        <section aria-label={`${dimension}分布`}>
          <h2 className="desk-lead">{dimension}分布</h2>
          {dimension === "连续在仓天数" && <p className="desk-note">仅统计当前在库设备 · 截至 {data.today}</p>}
          {!data.groups.length && <p className="work-empty">当前范围没有在库设备</p>}
          {data.groups.map(group => {
            const fraction = total ? (byCost ? group.cost : group.count) / total : 0;
            return <button key={group.key} className="analysis-bar" aria-pressed={group.key === selected} onClick={() => select(group.key)}>
              <span>{group.label}</span><small>{(fraction * 100).toFixed(1)}%</small>
              <strong>{byCost ? money(group.cost) : `${group.count} 台`}</strong>
              <span className="bar-track"><i style={{ width: `${fraction * 100}%` }} /></span>
            </button>;
          })}
        </section>
        <section aria-label="分组设备" ref={detailPanel}>
          <div className="desk-caption">
            <h2 className="desk-lead" aria-live="polite">{details.label} · {details.count} 台</h2>
            {selected && <button className="work-tool" onClick={() => select("")}>查看全部</button>}
            <button className="work-tool" disabled={!details.count} onClick={() => setExporting(true)}><FileDown size={15} />导出明细</button>
          </div>
          {!!selected && !!details.count && <p className="desk-note">分组成本 {money(details.cost)}　均价 {money(details.average ?? 0)}</p>}
          {details.items.map(item => {
            const Icon = icons[item.type] || Laptop;
            return <IntentLink key={item.id} className="analysis-device" href={detailAddress(state.pages, "inventory", item.id)}>
              <Icon size={20} aria-hidden />
              <span>{item.model}<small>{[item.code, item.sn, item.warehouse].filter(Boolean).join(" · ")}</small>
                <small>首次入库 {item.inboundDays !== null ? `${item.inboundDays} 天前` : "待核实"}
                  {item.destination === "在库" && (item.days !== null ? ` · 连续在仓 ${item.days} 天` : " · 在仓天数待核实")}</small>
              </span>
              <strong>{money(item.cost ?? 0)}<small>{[item.destination, item.customStatusName].filter(Boolean).join(" · ")}</small>
                {item.dueDate && <small>{item.overdue ? "逾期" : "到期"} {item.dueDate}</small>}</strong>
              <ChevronRight size={15} aria-hidden />
            </IntentLink>;
          })}
          {details.totalPages > 1 && <ListPages data={details} turn={value => {
            scrollToDetails.current = true;
            updateInventoryFilters({ reportPage: String(value) });
          }} />}
        </section>
      </div>}
      {exporting && <InventoryExport query={query.toString()} total={details.total} label={`${title} · ${details.label}`} close={() => setExporting(false)} />}
    </>}
  </>;
}
