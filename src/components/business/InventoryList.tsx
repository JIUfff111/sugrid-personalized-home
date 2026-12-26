import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChartNoAxesCombined, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { archives, devices, findDevices, type Device } from "../original-home/inventory-totals";
import { ListSearch, updateInventoryFilters } from "./ListTools";
import { DeviceActions, DeviceHistory, inbound } from "./DeviceActions";
import { Choice } from "./WorkControls";

const categories = ["", ...new Set(devices.map(device => device.type))];
type InventoryView = "inventory" | "devices" | "history";
const destinations = ["全部去向", ...new Set(archives.map(item => item.destination))];
type SortKey = "cost" | "date";

function DeviceProfile({ item, closeHref, history }: { item?: Device; closeHref: string; history: boolean }) {
  return (
    <section className="device-profile" aria-label="设备详情">
      <Link className="icon-button" href={closeHref} scroll={false} replace aria-label="关闭设备详情"><X size={18} /></Link>
      {item ? <>
        <h2>{item.model} <small>{item.code}</small></h2>
        <p>{item.spec} · SN {item.sn}</p>
        {history ? <DeviceHistory item={item} /> : <dl>
          <div><dt>归属仓</dt><dd>{item.warehouse}</dd></div>
          <div><dt>当前去向</dt><dd>{item.destination}</dd></div>
          <div><dt>首次入库</dt><dd>{inbound(item).date}</dd></div>
          <div><dt>采购成本</dt><dd>¥{item.cost.toLocaleString("zh-CN")}</dd></div>
          <div><dt>最近流转</dt><dd>{item.date} · {item.source}</dd></div>
          <div><dt>供应商</dt><dd>{inbound(item).supplier}</dd></div>
        </dl>}
        {!history && <DeviceActions key={item.code} items={[item]} />}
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
  const [selection, setSelection] = useState<string[] | null>(null);
  const query = params.get("search") || "";
  const type = categories.find(value => value === params.get("productType")) || "";
  const selected = params.get("inventoryId");
  const history = entry === "history";
  const destination = entry === "devices" ? params.get("destination") || "" : "";
  const filters = { warehouseId: warehouse, search: query, productType: type, destination };
  const results = findDevices(query, warehouse, entry !== "inventory").filter(device =>
    (!type || type === device.type) && (!destination || destination === device.destination));
  const checked = results.filter(row => selection?.includes(row.code));
  // Clearing a filter must not silently add previously hidden devices back to a batch.
  if (selection && checked.length !== selection.length) setSelection(checked.map(row => row.code));
  const allChecked = results.length > 0 && checked.length === results.length;
  const displayDate = (item: Device) => history ? item.date : inbound(item).date;
  results.sort((a, b) => {
    const difference = sort.key === "cost" ? a.cost - b.cost : displayDate(a).localeCompare(displayDate(b));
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
      <div className="work-toolbar stock-tools">
        <div className="work-tabs" role="group" aria-label="设备类型">
          {categories.map(value => (
            <button key={value} type="button" aria-pressed={type === value} onClick={() => updateInventoryFilters({ productType: value })}>
              {value || "全部"}
            </button>
          ))}
        </div>
        {entry === "devices" && <Choice label="设备去向" value={destination || destinations[0]} options={destinations}
          onChange={value => updateInventoryFilters({ destination: value === destinations[0] ? "" : value })} />}
        <ListSearch value={query} placeholder="筛选型号、编号或 SN" change={search => updateInventoryFilters({ search })} />
        {!history && <button className="work-tool" aria-pressed={!!selection} onClick={() => setSelection(selection ? null : [])}>{selection ? "取消多选" : "批量操作"}</button>}
        {!history && <Link className="work-tool" href={entryHref("analysis", { ...filters, status: entry === "devices" ? "all" : "current_stock" })}>
          <ChartNoAxesCombined size={18} aria-hidden="true" />库存分析
        </Link>}
      </div>
      {selection && <div className="batch-tools">
        <label><input type="checkbox" className="desk-check" checked={allChecked} disabled={!results.length}
          onChange={() => setSelection(allChecked ? [] : results.map(row => row.code))} />全选当前结果</label>
        <span aria-live="polite">已选 {checked.length} 台</span>
        <DeviceActions batch items={checked} />
      </div>}
      {selected && <DeviceProfile item={results.find(device => device.code === selected)} history={history} closeHref={entryHref(entry, filters)} />}
      <table className="work-table stock-ledger">
        <thead><tr>
          <th scope="col">设备型号 / 配置</th>
          <th scope="col" className="stock-code">设备编号 / SN</th>
          <th scope="col" className="stock-location">归属仓</th>
          <th scope="col" className="stock-source">{history ? "流转来源" : entry === "devices" ? "当前去向" : "入库方式"}</th>
          {sortable("date", history ? "最近流转" : "首次入库")}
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
                  {selection && <input className="desk-check" type="checkbox" aria-label={`选择 ${device.code}`} checked={selection.includes(device.code)}
                    onChange={event => setSelection(event.target.checked ? [...selection, device.code] : selection.filter(code => code !== device.code))} />}
                  <IntentLink className="stock-model" href={active ? entryHref(entry, filters) : detail} aria-expanded={active}>
                    <device.icon size={22} strokeWidth={1.55} aria-hidden="true" />
                    <span><strong>{device.model}</strong><small>{device.spec}</small>
                      <small className="narrow-code">{device.code} · {device.sn}</small>
                      <small className="narrow-warehouse">{device.warehouse}</small>
                      {entry === "devices" && <small className="narrow-destination">{device.destination}</small>}
                    </span>
                  </IntentLink>
                </td>
                <td className="stock-code">{device.code}<small>{device.sn}</small></td>
                <td className="stock-location">{device.warehouse}</td>
                <td className="stock-source">{history ? device.from : entry === "devices" ? device.destination : device.source}</td>
                <td className="stock-date">{displayDate(device)}</td>
                <td className="stock-cost">{history ? device.source : <><span>¥</span> {device.cost.toLocaleString("zh-CN")}</>}</td>
                <td className="stock-open"><ChevronRight size={16} aria-hidden="true" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!results.length && <div className="work-empty" role="status">没有符合条件的设备
        <button type="button" onClick={() => updateInventoryFilters({ productType: "", search: "", destination: "" })}>清空筛选</button>
      </div>}
      <p className="work-count" aria-live="polite">当前显示 {results.length} 台演示设备</p>
    </>
  );
}
