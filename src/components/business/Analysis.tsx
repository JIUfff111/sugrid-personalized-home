import { ArrowLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { findDevices, type Device } from "../original-home/inventory-totals";
import { inbound } from "./DeviceActions";
import { updateInventoryFilters } from "./ListTools";
import { Choice } from "./WorkControls";

const groups = {
  产品类型: (item: Device) => item.type,
  型号: (item: Device) => item.model,
  供应商: (item: Device) => inbound(item).supplier,
  去向: (item: Device) => item.destination,
  归属仓: (item: Device) => item.warehouse,
};
type Dimension = keyof typeof groups;
const dimensions = Object.keys(groups) as Dimension[];
const money = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const amount = (items: Device[]) => items.reduce((sum, item) => sum + item.cost, 0);

export function Analysis({ warehouse }: { warehouse: string }) {
  const params = useSearchParams();
  const all = params.get("status") === "all";
  const search = params.get("search") || "";
  const productType = params.get("productType") || "";
  const destination = params.get("destination") || "";
  const filters = { warehouseId: warehouse, search, productType, destination };
  const list = all ? "devices" : "inventory";
  const dimension = dimensions.find(key => key === params.get("dimension")) ?? "产品类型";
  const metric = params.get("metric") === "按成本" ? "按成本" : "按台数";
  const selected = params.get("group") || "";
  const rows = findDevices(search, warehouse, all).filter(item =>
    (!productType || item.type === productType) && (!destination || item.destination === destination));
  const cost = amount(rows);
  const buckets = new Map<string, Device[]>();
  for (const row of rows) {
    const key = groups[dimension](row);
    const bucket = buckets.get(key) ?? [];
    bucket.push(row);
    buckets.set(key, bucket);
  }
  const byCost = metric === "按成本";
  const ranked = Array.from(buckets, ([label, items]) => ({ label, items, cost: amount(items) }))
    .sort((a, b) => byCost ? b.cost - a.cost : b.items.length - a.items.length);
  const drill = buckets.get(selected);
  return <>
    <div className="work-toolbar analysis-top">
      <div className="work-tabs" role="group" aria-label="分析维度">
        {dimensions.map(key => <button key={key} aria-pressed={key === dimension}
          onClick={() => updateInventoryFilters({ dimension: key })}>{key}</button>)}
      </div>
      <Choice label="分析排序" options={["按台数", "按成本"]} value={metric} onChange={metric => updateInventoryFilters({ metric })} />
      <IntentLink className="work-tool" href={entryHref(list, filters)}><ArrowLeft size={16} />返回清单</IntentLink>
    </div>
    <div className="analysis-scope">
      <div><h2 className="desk-lead">{[all ? "全部档案" : "在库设备", productType, destination, search].filter(Boolean).join(" · ")}</h2>
        <p className="desk-note">按匹配的演示明细统计</p></div>
      <dl>{[["匹配台数", `${rows.length} 台`], ["采购成本", money(cost)], ["平均单价", rows.length ? money(cost / rows.length) : "—"]].map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>
    {ranked.length === 0 ? <p className="work-empty">当前范围没有匹配的设备</p> : <div className="analysis-body">
      <section aria-label={`${dimension}分布`}>
        <h2 className="desk-lead">{dimension}分布</h2>
        {ranked.map(group => {
          const fraction = byCost ? group.cost / cost : group.items.length / rows.length;
          return <button key={group.label} className="analysis-bar" aria-pressed={group.label === selected}
            onClick={() => updateInventoryFilters({ group: selected === group.label ? "" : group.label })}>
            <span>{group.label}</span><small>{(fraction * 100).toFixed(1)}%</small>
            <strong>{byCost ? money(group.cost) : `${group.items.length} 台`}</strong>
            <span className="bar-track"><i style={{ width: `${fraction * 100}%` }} /></span>
          </button>;
        })}
      </section>
      <section aria-label="分组设备">
        <div className="desk-caption"><h2 className="desk-lead">{drill ? selected : "全部设备"}</h2><small>{(drill || rows).length} 台</small>
          {drill && <button onClick={() => updateInventoryFilters({ group: "" })}>查看全部</button>}
        </div>
        {(drill || rows).map(item => <IntentLink key={item.code} className="analysis-device" href={entryHref(list, { ...filters, inventoryId: item.code })}>
          <item.icon size={20} /><span>{item.model}<small>{item.code} · {item.warehouse}</small></span>
          <strong>{money(item.cost)}</strong><ChevronRight size={15} />
        </IntentLink>)}
      </section>
    </div>}
  </>;
}
