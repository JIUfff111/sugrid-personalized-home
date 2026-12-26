import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChartNoAxesCombined, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { devices, findDevices } from "../original-home/inventory-totals";
import { ListSearch, updateInventoryFilters } from "./ListTools";

const categories = ["", ...new Set(devices.map(device => device.type))];
type InventoryView = "inventory" | "devices" | "history";
type Device = typeof devices[number];
type SortKey = "cost" | "date";

function DeviceProfile({ item, closeHref, history }: { item?: Device; closeHref: string; history: boolean }) {
  return (
    <section className="device-profile" aria-label="设备详情">
      <Link className="icon-button" href={closeHref} scroll={false} replace aria-label="关闭设备详情"><X size={18} /></Link>
      {item ? <>
        <h2>{item.model} <small>{item.code}</small></h2>
        <p>{item.spec} · SN {item.sn}</p>
        <dl>
          <div><dt>归属仓</dt><dd>{item.warehouse}</dd></div>
          <div><dt>采购成本</dt><dd>¥{item.cost.toLocaleString("zh-CN")}</dd></div>
          <div><dt>最近流转</dt><dd>{item.date} · {item.source}</dd></div>
          <div><dt>来源</dt><dd>{item.from}</dd></div>
        </dl>
        <Link className="profile-link" href={entryHref(history ? "devices" : "history", { inventoryId: item.code, warehouseId: item.warehouse })}>
          {history ? "查看设备档案" : "查看库存流转"}<ChevronRight size={15} />
        </Link>
      </> : <p role="status">当前清单中没有这台设备，请检查设备编号或仓库。</p>}
    </section>
  );
}

export function InventoryList({ entry, warehouse }: { entry: InventoryView; warehouse: string }) {
  const params = useSearchParams();
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "date", ascending: false });
  const query = params.get("search") || "";
  const type = categories.find(value => value === params.get("productType")) || "";
  const selected = params.get("inventoryId");
  const history = entry === "history";
  const filters = { warehouseId: warehouse, search: query, productType: type };
  const results = findDevices(query, warehouse).filter(device => !type || type === device.type);
  results.sort((a, b) => {
    const difference = sort.key === "cost" ? a.cost - b.cost : a.date.localeCompare(b.date);
    return sort.ascending ? difference : -difference;
  });

  function sortable(key: SortKey, label: string) {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.ascending ? ArrowUp : ArrowDown;
    return <th scope="col" className={`stock-${key}`} aria-sort={active ? (sort.ascending ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => setSort({ key, ascending: active && !sort.ascending })}>
        {label}<Icon size={14} aria-hidden="true" />
      </button>
    </th>;
  }

  return (
    <>
      <div className="work-toolbar">
        <div className="work-tabs" role="group" aria-label="设备类型">
          {categories.map(value => (
            <button key={value} type="button" aria-pressed={type === value} onClick={() => updateInventoryFilters({ productType: value })}>
              {value || "全部"}
            </button>
          ))}
        </div>
        <ListSearch value={query} placeholder="筛选型号、编号或 SN" change={search => updateInventoryFilters({ search })} />
        {entry === "inventory" && <Link className="work-tool" href={entryHref("analysis", { warehouseId: warehouse })}>
          <ChartNoAxesCombined size={18} aria-hidden="true" />库存分析
        </Link>}
      </div>
      {selected && <DeviceProfile item={results.find(device => device.code === selected)} history={history} closeHref={entryHref(entry, filters)} />}
      <table className="work-table stock-ledger">
        <thead><tr>
          <th scope="col">设备型号 / 配置</th>
          <th scope="col" className="stock-code">设备编号 / SN</th>
          <th scope="col" className="stock-location">{history ? "到达仓库" : "归属仓"}</th>
          <th scope="col" className="stock-source">{history ? "流转来源" : "入库方式"}</th>
          {sortable("date", history ? "流转日期" : "入库日期")}
          {history ? <th scope="col" className="stock-cost">流转类型</th> : sortable("cost", "采购成本")}
          <th scope="col" className="stock-open"><span className="sr-only">查看详情</span></th>
        </tr></thead>
        <tbody>
          {results.map(device => {
            const active = selected === device.code;
            const detail = entryHref(entry, { ...filters, inventoryId: device.code });
            return (
              <tr key={device.code} data-selected={active}>
                <td>
                  <IntentLink className="stock-model" href={active ? entryHref(entry, filters) : detail} aria-expanded={active}>
                    <device.icon size={22} strokeWidth={1.55} aria-hidden="true" />
                    <span><strong>{device.model}</strong><small>{device.spec}</small>
                      <small className="narrow-code">{device.code} · {device.sn}</small>
                      <small className="narrow-warehouse">{device.warehouse}</small>
                    </span>
                  </IntentLink>
                </td>
                <td className="stock-code">{device.code}<small>{device.sn}</small></td>
                <td className="stock-location">{device.warehouse}</td>
                <td className="stock-source">{history ? device.from : device.source}</td>
                <td className="stock-date">{device.date}</td>
                <td className="stock-cost">{history ? device.source : <><span>¥</span> {device.cost.toLocaleString("zh-CN")}</>}</td>
                <td className="stock-open"><ChevronRight size={16} aria-hidden="true" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!results.length && <div className="work-empty" role="status">没有符合条件的设备
        <button type="button" onClick={() => updateInventoryFilters({ productType: "", search: "" })}>清空筛选</button>
      </div>}
      <p className="work-count" aria-live="polite">当前显示 {results.length} 台演示设备</p>
    </>
  );
}
