import { useState } from "react";
import { ArrowUpRight, FileDown, Printer } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { archives, inbound, snapshotDate, type Device } from "../original-home/inventory-totals";
import { previewMovements, updateInventory, useInventoryPreview } from "./use-inventory-preview";
import { DateField } from "./DateField";
import { beijingDate } from "./business-time";
import { ActionDialog, Choice, ReviewDialog } from "./WorkControls";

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

export function DeviceProfile({ item, close, applyStatus }: { item?: Device; close: () => void; applyStatus?: ApplyStatus }) {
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
      <div><dt>采购单号</dt><dd><IntentLink href={entryHref("orders", { preview: "1", previewNumber: first.purchaseNo })}>{first.purchaseNo}<ArrowUpRight size={13} /></IntentLink></dd></div>
      {item.remarks && <div><dt>备注</dt><dd>{item.remarks}</dd></div>}
    </dl>
    <DeviceActions items={[item]} applyStatus={applyStatus} />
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

const definitions = Array.from(new Set(archives.map(item => item.customStatusId).filter(Boolean)));
const operations = { sales: "销售", rentals: "出租", transfers: "调拨", supplierReturns: "退供" };
export function statusBlocked(row: Device) {
  return !!row.reservation || !row.customStatusId && row.destination !== "在库";
}

const beforeStatus = new WeakMap<Device, Device>();
export function previewStatus(row: Device, action: string, data: FormData): Device {
  const previous = beforeStatus.get(row);
  if (previous && action === "撤销状态登记") return previous;
  const restore = action === "恢复普通在库" || action === "撤销状态登记";
  const external = data.get("实际位置") === "外部保管";
  const business = Object.keys(operations).filter(key => restore || data.getAll("可办理业务").includes(operations[key as keyof typeof operations]));
  const notes = [data.get("存放地点"), data.get("保管方"), data.get("备注")].filter(Boolean);
  const updated = { ...row, customStatusId: restore ? "" : String(data.get("目标状态")),
    date: beijingDate(), source: restore ? action : "状态登记", from: String(data.get("目标状态") || row.customStatusId),
    destination: external ? "外部保管" : "在库", business: business.length ? business : ["paused"],
    days: external ? null : row.days ?? 0, remarks: notes.join(" · ") || row.remarks };
  beforeStatus.set(updated, row);
  return updated;
}
export function capability(item: Device) {
  if (item.reservation) return item.reservation.startsWith("DB-") ? "调拨占用" : "换货预留";
  if (item.business.includes("paused")) return "全部暂停";
  const allowed = Object.entries(operations).filter(([key]) => item.business.includes(key));
  return allowed.length ? `可${allowed.map(([, label]) => label).join("、")}` : "暂不可办";
}

function StatusFields() {
  const [place, setPlace] = useState("仓内");
  const [definition, setDefinition] = useState(definitions[0]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const external = place === "外部保管";
  return <>
    <label>目标状态<Choice label="目标状态" name="目标状态" options={definitions} value={definition}
      onChange={value => { setDefinition(value); setAllowed([]); }} /></label>
    <label>实际位置<Choice name="实际位置" label="实际位置" options={["仓内", "外部保管"]} value={place} onChange={setPlace} /></label>
    <label>存放地点<input name="存放地点" required={external} placeholder={external ? "请填写外部地点" : "库位或区域"} /></label>
    <label>{external ? "保管方" : "负责人"}<input name={external ? "保管方" : "负责人"} required={external} /></label>
    <label>登记原因<input name="登记原因" placeholder="选填" /></label><label>预计归还日<DateField name="预计归还日" label="预计归还日" /></label>
    <fieldset className="desk-wide inventory-checks"><legend>可办理业务</legend>
      {Object.values(operations).map(label => <label key={label}><input type="checkbox" name="可办理业务" value={label} className="desk-check"
        checked={allowed.includes(label)} onChange={event => setAllowed(event.target.checked ? [...allowed, label] : allowed.filter(value => value !== label))} />{label}</label>)}
      <button type="button" onClick={() => setAllowed(allowed.length === 4 ? [] : Object.values(operations))}>{allowed.length === 4 ? "全部暂停" : "全部开放"}</button>
      {!allowed.length && <input type="hidden" name="可办理业务" value="全部暂停" />}
    </fieldset>
  </>;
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

export function StatusDirectory({ close }: { close: () => void }) {
  const [edit, setEdit] = useState<string>();
  const inventory = useInventoryPreview();
  if (edit !== undefined) return <ReviewDialog title={edit ? "编辑状态定义" : "新增状态定义"} onClose={() => setEdit(undefined)}>
    <div className="desk-fields"><label>名称<input name="名称" defaultValue={edit} required /></label>
      <label>启用状态<Choice name="启用状态" label="启用状态" options={["启用", "停用"]} defaultValue="启用" /></label>
      <label className="desk-wide">使用说明<textarea name="使用说明" rows={2} /></label></div>
  </ReviewDialog>;
  return <ActionDialog title="库存状态管理" onClose={close} footer={<button className="desk-secondary" onClick={() => setEdit("")}>新增状态</button>}>
    {definitions.map(name => <button key={name} className="stock-definition" onClick={() => setEdit(name)}>
      <strong>{name}</strong><span>{inventory.filter(item => item.customStatusId === name).length} 台</span>编辑</button>)}
  </ActionDialog>;
}

type ApplyStatus = (items: Device[], action: string, data: FormData) => void;

export function DeviceActions({ items, batch = false, applyStatus, onExport }: {
  items: Device[];
  batch?: boolean;
  applyStatus?: ApplyStatus;
  onExport?: () => void;
}) {
  const [action, setAction] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const item = items[0];
  if (!item) return null;
  const codes = items.map(row => row.code).join(",");
  const blocked = items.filter(statusBlocked);
  const eligible = items.filter(row => !statusBlocked(row));
  const existing = eligible.filter(row => row.customStatusId);
  const register = existing.length && existing.length === eligible.length ? "转状态" : "登记状态";
  const statusAction = [register, "恢复普通在库", "撤销状态登记"].includes(action);
  const targets = statusAction ? eligible : items;
  const close = () => { setAction(""); setReviewed(false); };
  const allowed = (key: string) => items.every(row => row.business.includes(key));
  const renting = item.from.startsWith("租赁单");
  const serviceId = item.reservation.startsWith("SH-") ? item.reservation : item.from.startsWith("售后单") ? item.from.split(" ")[1] : "";
  const transferId = item.reservation.startsWith("DB-") ? item.reservation : item.from.startsWith("调拨单") ? item.from.split(" ")[1] : "";
  return <div className="desk-actions device-actions">
    {allowed("sales") && <IntentLink href={entryHref("sale", batch ? { ids: codes } : { inventoryId: item.code })}>销售出库<ArrowUpRight size={14} /></IntentLink>}
    {items.length === 1 && allowed("rentals") && <IntentLink href={entryHref("rental", { inventoryId: item.code })}>出租</IntentLink>}
    {(batch || allowed("transfers")) && <IntentLink href={entryHref("transfer", { ids: codes })}>调拨{batch && "所选"}</IntentLink>}
    {(!blocked.length || batch) && <button onClick={() => setAction(register)}>{register}</button>}
    {!!existing.length && existing.length === eligible.length && <button onClick={() => setAction("恢复普通在库")}>恢复普通在库</button>}
    {!batch && !item.reservation && (item.customStatusId || beforeStatus.has(item)) && <button onClick={() => setAction("撤销状态登记")}>撤销登记</button>}
    {!batch && <button onClick={() => setAction("编辑资料")}>编辑资料</button>}
    {!batch && !item.customStatusId && allowed("transfers") && ["笔记本电脑", "平板电脑"].includes(item.type) &&
      <button onClick={() => setAction("资产变更")}>资产变更</button>}
    {!batch && renting && <IntentLink href={entryHref("rental", { orderKey: `order:${item.from.split(" ")[1]}` })}>租赁订单</IntentLink>}
    {!batch && serviceId && <IntentLink href={entryHref("service", { recordId: serviceId })}>关联售后单 {serviceId}</IntentLink>}
    {!batch && transferId && <IntentLink href={entryHref("transfer", { transferId })}>查看调拨单 {transferId}</IntentLink>}
    {!batch && ["已售", "售后暂存"].includes(item.destination) && <IntentLink href={entryHref("records", { sn: item.sn })}>销售记录</IntentLink>}
    {!batch && allowed("supplierReturns") && <IntentLink href={entryHref("returns", { inventoryId: item.code })}>申请退供</IntentLink>}
    <IntentLink href={`/settings/print/preview?ids=${encodeURIComponent(codes)}`}><Printer size={15} />打印标签</IntentLink>
    {onExport && <button type="button" onClick={onExport}><FileDown size={15} />导出所选</button>}
    {statusAction && !reviewed && (blocked.length > 0 || items.length > 100) ? <ActionDialog title="核对可处理设备" onClose={close} footer={<>
        <button className="desk-secondary" onClick={close}>取消</button>
        {!!eligible.length && items.length <= 100 && <button className="button button-primary work-action" onClick={() => setReviewed(true)}>仅处理 {eligible.length} 台</button>}
      </>}>
        <p className="trade-scope">已选 {items.length} 台 · 可处理 {eligible.length} 台 · 受限 {blocked.length} 台</p>
        {items.length > 100 && <p className="stock-warning" role="alert">每次最多处理 100 台，请减少选择。</p>}
        {blocked.map(row => <p className="desk-note" key={row.code}>{row.code} · {row.reservation ? `${capability(row)} ${row.reservation}` : row.destination}，请先处理关联单据。</p>)}
      </ActionDialog> : action && <ReviewDialog title={action} onClose={close}
        onConfirm={statusAction ? data => {
          if (applyStatus) applyStatus(targets, action, data);
          else updateInventory(targets.map(row => previewStatus(row, action, data)));
        } : undefined} summary={<div className="desk-caption">
        <strong>{batch ? `本次处理 ${targets.length} 台` : item.model}</strong><small>{targets.map(row => row.code).join("、")}</small>
      </div>}>
        <div className="desk-fields">
          {action === "编辑资料" && <>
            <label>设备编号<input name="设备编号" defaultValue={item.code} /></label><label>序列号 SN<input name="序列号 SN" defaultValue={item.sn} /></label>
            <label>型号<input name="型号" defaultValue={item.model} /></label><label>配置<input name="配置" defaultValue={item.spec} /></label>
          </>}
          {action === "资产变更" && <>
            <p className="desk-wide desk-note">当前配置　{item.spec}</p>
            <label>变更后内存<input name="变更后内存" placeholder={item.ram} /></label><label>变更后硬盘<input name="变更后硬盘" placeholder={item.storage} /></label>
          </>}
          {action === register && <StatusFields />}
          {action === "恢复普通在库" && <fieldset className="desk-wide inventory-checks"><label><input type="checkbox" name="已回管理仓" value="是" required className="desk-check" />确认所选设备已回到管理仓</label></fieldset>}
          {statusAction && (existing.length > 0 || action === "撤销状态登记") && <label className="desk-wide">{action === "撤销状态登记" ? "撤销原因" : "原状态处理结果"}<input required name="处理说明" /></label>}
          <label className="desk-wide">备注<textarea rows={2} name="备注" defaultValue={action === "编辑资料" ? item.remarks : ""} placeholder="选填" /></label>
        </div>
      </ReviewDialog>}
  </div>;
}
