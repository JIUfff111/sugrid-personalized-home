import { useState } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { warehouseOptions, type Device } from "../original-home/inventory-totals";
import { Choice, ReviewDialog } from "./WorkControls";

const firstEntries: Record<string, [string, string, string]> = {
  "SC-1125": ["2026-11-25", "恒信科技", warehouseOptions[0]],
  "SC-1203": ["2026-12-03", "云海电子", warehouseOptions[1]],
  "SC-1251": ["2026-12-12", "远景数码", warehouseOptions[0]],
  "SC-1275": ["2026-11-25", "远景数码", warehouseOptions[0]],
  "SC-1004": ["2026-12-04", "远景数码", warehouseOptions[0]],
  "SC-1003": ["2026-12-03", "云海电子", warehouseOptions[1]],
  "SC-1006": ["2026-12-06", "恒信科技", warehouseOptions[2]],
};

export function inbound(item: Device) {
  const [date, supplier, warehouse] = firstEntries[item.code] || [item.date, item.from, item.warehouse];
  return { date, supplier, warehouse };
}

const intermediate: Record<string, string[]> = {
  "SC-1125": ["2026-12-24 16:08:00", "调拨发运", "上海 · 一号仓 → 苏州 · 二号仓", "DB-1224-01"],
  "SC-1203": ["2026-12-18 15:30:00", "调拨发运", "苏州 · 二号仓 → 杭州 · 三号仓", "DB-1218-03"],
  "SC-1251": ["2026-12-16 09:20:00", "租赁出库", "上海 · 一号仓 → 周扬", "ZL-1023"],
  "SC-1004": ["2026-12-24 10:23:00", "销售出库", "上海 · 一号仓 → 门店零售", "XS-1226-03"],
  "SC-1003": ["2026-12-23 15:12:00", "销售出库", "苏州 · 二号仓 → 线上商城", "XS-1226-01"],
};

export function DeviceHistory({ item }: { item: Device }) {
  const first = inbound(item);
  const entries = [[`${first.date} 09:10:00`, "采购入库", `${first.supplier} → ${first.warehouse}`, "陈晓"]];
  if (intermediate[item.code]) entries.unshift(intermediate[item.code]);
  if (item.source !== "采购入库") {
    const times: Record<string, string> = { "SC-1004": "08:20:00", "SC-1003": "09:32:00" };
    const location = item.destination === "在库" ? item.warehouse : `${item.warehouse} · ${item.destination}`;
    entries.unshift([`${item.date} ${times[item.code] || "14:35:00"}`, item.source, location, item.from]);
  }
  return <ol className="device-timeline" aria-label="设备流转履历">
    {entries.map(([time, action, location, reference]) => <li key={time}>
      <time>{time}</time><strong>{action}</strong><span>{location}</span><span>{reference}</span>
    </li>)}
  </ol>;
}

function StatusFields() {
  const [place, setPlace] = useState("仓内");
  return <>
    <label>状态名称<input name="状态名称" placeholder="如样机展示" /></label>
    <label>实际位置<Choice name="实际位置" label="实际位置" options={["仓内", "外部保管"]} value={place} onChange={setPlace} /></label>
    <label>存放地点<input name="存放地点" /></label>
    <label>{place === "仓内" ? "负责人" : "保管方"}<input name={place === "仓内" ? "负责人" : "保管方"} /></label>
    <label>登记原因<input name="登记原因" /></label><label>预计归还日<input name="预计归还日" placeholder="YYYY-MM-DD" /></label>
    <fieldset className="desk-wide desk-actions"><legend className="desk-note">可办理业务</legend>
      {["销售", "出租", "调拨", "退供"].map(label => <label key={label}><input type="checkbox" name="可办理业务" value={label} className="desk-check" /> {label}</label>)}
    </fieldset>
  </>;
}

export function DeviceActions({ items, batch = false }: { items: Device[]; batch?: boolean }) {
  const [action, setAction] = useState("");
  const item = items[0];
  if (!item) return null;
  const codes = items.map(row => row.code).join(",");
  const inStock = items.every(row => row.destination === "在库");
  return <div className="desk-actions device-actions">
    {!batch && <button onClick={() => setAction("编辑资料")}>编辑资料</button>}
    {inStock && <>
      {!batch && item.type !== "手机" && <button onClick={() => setAction("资产变更")}>资产变更</button>}
      <button onClick={() => setAction("登记状态")}>登记状态</button>
      <IntentLink href={entryHref("transfer", { ids: codes })}>调拨{batch && "所选"}</IntentLink>
      {!batch && <IntentLink href={entryHref("sale", { inventoryId: item.code })}>销售出库<ArrowRight size={14} /></IntentLink>}
    </>}
    {!batch && item.from.startsWith("租赁单") && <IntentLink href={entryHref("rental", { orderKey: `order:${item.from.split(" ")[1]}` })}>租赁订单<ChevronRight size={14} /></IntentLink>}
    {!batch && item.from.startsWith("售后单") && <IntentLink href={entryHref("service", { recordId: item.from.split(" ")[1] })}>关联售后单<ChevronRight size={14} /></IntentLink>}
    {!batch && ["已售", "售后暂存"].includes(item.destination) && <IntentLink href={entryHref("records", { sn: item.sn })}>销售记录</IntentLink>}
    <IntentLink href={`/settings/print/preview?ids=${encodeURIComponent(codes)}`}>打印标签</IntentLink>
    {batch && <button onClick={() => setAction("导出清单")}>导出所选</button>}
    {action && <ReviewDialog title={action} onClose={() => setAction("")} summary={<div className="desk-caption">
      <strong>{batch ? `已选 ${items.length} 台` : item.model}</strong><small>{items.map(row => row.code).join("、")}</small>
    </div>}>
      <div className="desk-fields">
        {action === "编辑资料" && <>
          <label>设备编号<input name="设备编号" defaultValue={item.code} /></label>
          <label>序列号 SN<input name="序列号 SN" defaultValue={item.sn} /></label>
          <label>型号<input name="型号" defaultValue={item.model} /></label>
          <label>配置<input name="配置" defaultValue={item.spec} /></label>
        </>}
        {action === "资产变更" && <>
          <p className="desk-wide desk-note">当前配置　{item.spec}</p>
          <label>变更后内存<input name="变更后内存" placeholder="保持原值" /></label>
          <label>变更后硬盘<input name="变更后硬盘" placeholder="保持原值" /></label>
        </>}
        {action === "登记状态" && <StatusFields />}
        {action === "导出清单" ? <label className="desk-wide">导出内容<Choice name="导出内容" label="导出内容" options={["设备基础资料", "设备资料与采购成本"]} defaultValue="设备基础资料" /></label>
          : <label className="desk-wide">备注<textarea rows={2} name="备注" placeholder="选填" /></label>}
      </div>
    </ReviewDialog>}
  </div>;
}
