import { useRef, useState } from "react";
import { ArrowLeft, ChevronRight, FileDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { IntentLink } from "../original-home/IntentLink";
import { snapshotDate, type Device } from "../original-home/inventory-totals";
import { DeviceProfile, ExportList } from "./DeviceActions";
import { conditions, fields, inventoryHref, inventoryScope, matchDevices, places, type InventoryScope } from "./inventory-view";
import { updateInventoryFilters } from "./ListTools";
import { useInventoryPreview } from "./use-inventory-preview";
import { Choice } from "./WorkControls";

function ageBand(item: Device) {
  if (item.destination !== "在库") return null;
  if (item.days === null || !Number.isFinite(item.days)) return "日期待核实";
  if (item.days <= 7) return "0–7 天";
  if (item.days <= 30) return "8–30 天";
  if (item.days < 90) return "31–89 天";
  return "90 天及以上";
}

const groups = {
  产品类型: (item: Device) => item.type,
  品牌: (item: Device) => item.brand,
  型号: (item: Device) => item.model,
  去向: (item: Device) => item.destination,
  自定义状态: (item: Device) => item.customStatusId || "未设置",
  供应商: (item: Device) => item.inbound.supplier,
  归属仓: (item: Device) => item.warehouse,
  连续在仓天数: ageBand,
};

const attention = [
  { label: "在仓 ≥90 天", matches: (item: Device) => (item.days ?? 0) >= 90 },
  { label: "逾期未还", matches: (item: Device) => item.overdue },
  { label: "待核实", matches: (item: Device) => item.destination === "待核实" || !Number.isFinite(item.inboundDays)
    || (item.destination === "在库" && !Number.isFinite(item.days)) || (item.destination === "出租中" && !item.dueDate) },
];
type Dimension = keyof typeof groups;
const dimensions = Object.keys(groups) as Dimension[];
const money = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const amount = (items: Device[]) => items.reduce((sum, item) => sum + item.cost, 0);

function scopeLabels(scope: InventoryScope) {
  const labels = fields.filter(key => key !== "warehouseId" && scope.active[key]).map(key => {
    const value = scope.active[key];
    if (key === "touchScreen") return value === "1" ? "触屏" : "非触屏";
    return `${conditions[key]} ${value}`;
  });
  const business: Record<string, string> = { sales: "可销售", rentals: "可出租", transfers: "可调拨", supplierReturns: "可退供", paused: "暂停业务" };
  if (scope.business) labels.push(business[scope.business]);
  if (scope.serials.length) labels.push(`精确查找 ${scope.serials.length} 条`);
  return [...labels, ...scope.custom, scope.search, scope.config].filter(Boolean).join(" · ");
}

export function Analysis({ warehouse }: { warehouse: string }) {
  const params = useSearchParams();
  const archives = useInventoryPreview();
  const detailPanel = useRef<HTMLElement>(null);
  const [exporting, setExporting] = useState(false);
  const [device, setDevice] = useState("");
  const scope = inventoryScope(params);
  const rows = matchDevices(archives, scope);
  const dimension = dimensions.find(key => key === params.get("dimension")) ?? "产品类型";
  const metric = params.get("metric") === "按成本" ? "按成本" : "按台数";
  const selected = params.get("group") || "";
  const cost = amount(rows);
  const buckets = new Map<string, Device[]>();
  for (const row of rows) {
    const key = groups[dimension](row);
    if (key === null) continue;
    const bucket = buckets.get(key) ?? [];
    bucket.push(row);
    buckets.set(key, bucket);
  }
  const byCost = metric === "按成本";
  const ranked = Array.from(buckets, ([label, items]) => ({ label, items, cost: amount(items) }))
    .sort((a, b) => byCost ? b.cost - a.cost : b.items.length - a.items.length);
  const total = ranked.reduce((sum, group) => sum + (byCost ? group.cost : group.items.length), 0);
  const alerts = attention.map(({ label, matches }) => ({ label, items: rows.filter(matches) }));
  const alert = alerts.find(group => selected === `关注-${group.label}`);
  const drill = alert || ranked.find(group => selected === group.label);
  const byAge = dimension === "连续在仓天数";
  const details = drill?.items ?? (byAge ? rows.filter(item => item.destination === "在库") : rows);
  const label = drill?.label || (byAge ? "在库设备" : "全部匹配");
  function select(group: string) {
    updateInventoryFilters({ group: selected === group ? "" : group });
    if (group && group !== selected && window.matchMedia("(max-width: 760px)").matches) {
      detailPanel.current?.scrollIntoView({ block: "start" });
    }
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
      <IntentLink className="work-tool" href={inventoryHref(params)}><ArrowLeft size={16} />返回清单</IntentLink>
    </div>
    <div className="analysis-scope report-scope">
      <div><h2 className="desk-lead">{warehouse || "全部仓库"} · {places[scope.status]}</h2>
        <p className="desk-note">{scopeLabels(scope) || `截至 ${snapshotDate}`}</p></div>
      <dl>{[["匹配台数", `${rows.length} 台`], ["采购成本", money(cost)], ["平均单价", rows.length ? money(cost / rows.length) : "—"]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>
    <div className="report-attention" role="group" aria-label="当前范围需关注的设备">
      {alerts.map(group => <button key={group.label} aria-pressed={alert === group} disabled={!group.items.length && alert !== group}
        onClick={() => select(`关注-${group.label}`)}>{group.label}<strong>{group.items.length}</strong></button>)}
    </div>
    {!rows.length ? <p className="work-empty">当前范围没有匹配的设备</p> : <div className="analysis-body report-body">
      <section aria-label={`${dimension}分布`}>
        <h2 className="desk-lead">{dimension}分布</h2>
        {byAge && <p className="desk-note">仅统计当前在库设备 · 截至 {snapshotDate}</p>}
        {!ranked.length && <p className="work-empty">当前范围没有在库设备</p>}
        {ranked.map(group => {
          const fraction = total ? (byCost ? group.cost : group.items.length) / total : 0;
          return <button key={group.label} className="analysis-bar" aria-pressed={group.label === selected}
            onClick={() => select(group.label)}>
            <span>{group.label}</span><small>{(fraction * 100).toFixed(1)}%</small>
            <strong>{byCost ? money(group.cost) : `${group.items.length} 台`}</strong>
            <span className="bar-track"><i style={{ width: `${fraction * 100}%` }} /></span>
          </button>;
        })}
      </section>
      <section aria-label="分组设备" ref={detailPanel}>
        <div className="desk-caption">
          <h2 className="desk-lead" aria-live="polite">{label} · {details.length} 台</h2>
          {drill && <button className="work-tool" onClick={() => select("")}>查看全部</button>}
          <button className="work-tool" disabled={!details.length} onClick={() => setExporting(true)}><FileDown size={15} />导出明细</button>
        </div>
        {details.map(item => <button key={item.code} className="analysis-device" onClick={() => setDevice(item.code)}>
          <item.icon size={20} aria-hidden />
          <span>{item.model}<small>{item.code} · {item.sn}</small>
            <small>首次入库 {Number.isFinite(item.inboundDays) ? `${item.inboundDays} 天前` : "待核实"}
              {item.destination === "在库" && (Number.isFinite(item.days) ? ` · 连续在仓 ${item.days} 天` : " · 在仓天数待核实")}</small>
          </span>
          <strong>{money(item.cost)}<small>{item.destination}{item.customStatusId && ` · ${item.customStatusId}`}</small>
            {item.dueDate && <small>{item.overdue ? "逾期" : "到期"} {item.dueDate}</small>}</strong>
          <ChevronRight size={15} aria-hidden />
        </button>)}
      </section>
    </div>}
    {exporting && <ExportList rows={details} selected={[]} title={`导出明细 · ${label}`} close={() => setExporting(false)} />}
    {device && <DeviceProfile item={archives.find(item => item.code === device)} close={() => setDevice("")} />}
  </>;
}
