import { useState } from "react";
import { archives, inbound, snapshotDate, type Device } from "../original-home/inventory-totals";
import { previewMovements } from "./use-inventory-preview";
import { ActionDialog, Choice, ReviewDialog } from "./WorkControls";

// Read-only sample details used by the QA report and movement previews.
export { inbound };

const intermediate: Record<string, string[]> = {
  "SC-1125": ["2026-12-24 16:08:00", "调拨发运", "上海 · 一号仓 → 苏州 · 二号仓", "DB-1224-01"],
  "SC-1203": ["2026-12-18 15:30:00", "调拨发运", "苏州 · 二号仓 → 杭州 · 三号仓", "DB-1218-03"],
  "SC-1251": ["2026-12-16 09:20:00", "租赁出库", "上海 · 一号仓 → 周扬", "ZL-1023"],
  "SC-1004": ["2026-12-24 10:23:00", "销售出库", "上海 · 一号仓 → 门店零售", "XS-1226-03"],
  "SC-1003": ["2026-12-23 15:12:00", "销售出库", "苏州 · 二号仓 → 线上商城", "XS-1226-01"],
};

function initialEvents(item: Device) {
  const first = inbound(item);
  const entries = [[`${first.date} 09:10:00`, "采购入库", `${first.supplier} → ${first.warehouse}`, first.purchaseNo]];
  if (intermediate[item.code]) entries.unshift(intermediate[item.code]);
  if (item.source !== "采购入库") {
    const times: Record<string, string> = { "SC-1004": "08:20:00", "SC-1003": "09:32:00" };
    const location = item.code === "SC-1280" ? "杭州 · 三号仓 → 上海 · 一号仓"
      : item.destination === "在库" ? item.warehouse : `${item.warehouse} · ${item.destination}`;
    entries.unshift([`${item.date} ${times[item.code] || "14:35:00"}`, item.source, location, item.from]);
  }
  if (item.reservation) entries.unshift([item.reservation === "SH-0321" ? "2026-12-24 11:30:00" : `${snapshotDate} 15:10:00`, capability(item), item.warehouse, item.reservation]);
  if (item.customStatusId && item.destination === "在库" && item.source !== "状态登记") entries.unshift(["2026-12-24 10:28:00", "状态登记", item.warehouse, item.customStatusId]);
  return entries.map(([time, action, location, reference]) => ({ time, action, location, reference, item,
    actor: action === "调拨发运" ? item.code === "SC-1280" ? "李宁" : "王宁" : "陈晓" }));
}

const sampleEvents = new Map(archives.map(item => [item.code, initialEvents(item)]));
export function machineEvents(item: Device) {
  const baseline = sampleEvents.get(item.code) ?? [];
  return [...previewMovements(item.code), ...baseline].map(event => ({ ...event, item }));
}

export function DeviceProfile({ item, close }: { item?: Device; close: () => void }) {
  if (!item) return <ActionDialog title="设备详情" onClose={close}>未找到此设备，请检查编号与仓库。</ActionDialog>;
  const first = item.inbound;
  return <ActionDialog title={`${item.model} · ${item.code}`} wide onClose={close}>
    <div className="desk-caption"><strong>{item.sn}</strong><small>{item.spec}</small></div>
    <dl className="desk-summary stock-facts">
      <div><dt>归属仓</dt><dd>{item.warehouse}</dd></div>
      <div><dt>去向 / 状态</dt><dd>{[item.destination, item.customStatusId].filter(Boolean).join(" · ")}</dd></div>
      <div><dt>业务资格</dt><dd>{capability(item)}</dd></div>
      <div><dt>首次入库</dt><dd>{first.date} · {item.inboundDays} 天</dd></div>
      <div><dt>连续在仓</dt><dd>{item.days === null ? "—" : `${item.days} 天`}</dd></div>
      <div><dt>采购成本</dt><dd>¥{item.cost.toLocaleString("zh-CN")}</dd></div>
      <div><dt>供应商</dt><dd>{first.supplier}</dd></div>
      <div><dt>采购单号</dt><dd>{first.purchaseNo}</dd></div>
      {item.remarks && <div><dt>备注</dt><dd>{item.remarks}</dd></div>}
    </dl>
    <h3 className="desk-lead">流转履历</h3><DeviceHistory item={item} />
  </ActionDialog>;
}

export function DeviceHistory({ item }: { item: Device }) {
  return <ol className="device-timeline" aria-label="设备流转履历">
    {machineEvents(item).map(({ time, action, location, reference, actor }, index) => <li key={`${time}-${index}`}>
      <time>{time}</time><strong>{action}</strong><span>{location}</span><span>{reference} · {actor}</span>
    </li>)}
  </ol>;
}

const operations = { sales: "销售", rentals: "出租", transfers: "调拨", supplierReturns: "退供" };
export function capability(item: Device) {
  if (item.reservation) return item.reservation.startsWith("DB-") ? "调拨占用" : "换货预留";
  if (item.business.includes("paused")) return "全部暂停";
  const allowed = Object.entries(operations).filter(([key]) => item.business.includes(key));
  return allowed.length ? `可${allowed.map(([, label]) => label).join("、")}` : "暂不可办";
}

export function ExportList({ rows, selected, title = "导出库存", close }: { rows: Device[]; selected: Device[]; title?: string; close: () => void }) {
  const [mode, setMode] = useState(selected.length ? "所选设备" : "全部匹配");
  const items = mode === "所选设备" ? selected : rows;
  const options = ["设备编号", "序列号", "品牌型号", "配置", "归属仓", "实际去向", "首次入库", "连续在仓天数", "采购来源", "采购成本", "备注"];
  const [columns, setColumns] = useState(options.slice(0, 8));
  return <ReviewDialog title={title} onClose={close} summary={<div className="desk-caption"><strong>共 {items.length} 台</strong><small>{columns.length} 个字段</small></div>}>
    <div className="desk-fields"><label className="desk-wide">导出范围<Choice label="导出范围" name="导出范围" value={mode} onChange={setMode}
      options={selected.length && rows.length ? ["所选设备", "全部匹配"] : [mode]} /></label>
      <fieldset className="desk-wide inventory-checks"><legend>导出字段</legend>
        {options.map(column => <label key={column}><input type="checkbox" className="desk-check" value={column}
          checked={columns.includes(column)} disabled={columns.length === 1 && columns.includes(column)}
          onChange={event => setColumns(event.target.checked ? [...columns, column] : columns.filter(name => name !== column))} />{column}</label>)}
      </fieldset>
      <input type="hidden" name="导出字段" value={columns.join("、")} />
      <input type="hidden" name="核对设备" value={items.map(item => item.code).join("、")} />
    </div>
  </ReviewDialog>;
}
