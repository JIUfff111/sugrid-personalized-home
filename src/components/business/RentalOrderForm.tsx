import { useState } from "react";
import { X } from "lucide-react";
import type { RentalCatalog, RentalOrder } from "@/modules/rentals/read";
import { billingLabels, cents, duration, paymentLabels, type BillingUnit } from "@/modules/rentals/terms";
import type { SaleDesk, SaleDevice } from "@/modules/sales/types";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { beijingDate, validDate } from "./business-time";
import { CopyValue } from "./CopyValue";
import { DateField } from "./DateField";
import { IdChoice, RequestState } from "./InventoryRequest";
import { field, OperationReview } from "./OperationReview";
import { Field, Pick } from "./service-actions";
import { money, saleLookup } from "./sale-entry";
import { StockPicker } from "./StockPicker";
import { ActionDialog, Choice, DialogFlow } from "./WorkControls";

export type RentalReceipt = {
  id: string; rentalNo: string; orderKey: string; recordNo?: string; netDue?: number; settlement: RentalOrder["settlement"];
};
export type RentalCallbacks = { saved: (receipt: RentalReceipt) => void; close: () => void };
export const rentals = "/api/rentals";
const stock = { endpoint: rentals + "?resource=stock", label: "可租" };
const unitPrice = { day: "日租金", month: "月租金", fixed: "本期租金" };

type Props = RentalCallbacks & { order?: RentalOrder; initialId?: string; edit?: boolean };
type Line = { item: SaleDevice; price: string; deposit: string };

export function orderVersion(order: RentalOrder) {
  return { orderKey: order.orderKey, expectedRevision: order.revision, rentalOrderId: order.orderId };
}

export function PaymentPlan({ order }: { order?: RentalOrder }) {
  const [plan, setPlan] = useState(paymentLabels[order?.settlement.paymentPlan || "prepaid"]);
  return <>
    <Pick label="收款约定" options={Object.values(paymentLabels)} value={plan} change={setPlan} />
    <Field label={plan === "后结" ? "约定收款日（必填）" : "约定收款日"} name="约定收款日" kind="date" value={order?.settlement.collectionDate || ""} />
  </>;
}

export function paymentPlan(data: FormData) {
  const paymentPlan = field(data,"收款约定") === "后结" ? "postpaid" : "prepaid";
  const collectionDate = field(data,"约定收款日");
  if ((paymentPlan === "postpaid" || collectionDate) && !validDate(collectionDate)) return "请填写有效的约定收款日";
  return { paymentPlan, collectionDate };
}

function CustomerFields({ order, catalog }: { order?: RentalOrder; catalog: RentalCatalog }) {
  const [handler, setHandler] = useState(order?.handlerUserId || catalog.actor);
  const [source, setSource] = useState(order?.sourceType === "online" ? "线上" : "线下");
  const users = [...catalog.handlers];
  if (order?.handlerUserId && !users.some(user => user.id === order.handlerUserId)) {
    users.push({ id: order.handlerUserId, name: `${order.handlerName || "原经手账号"}（已停用）` });
  }
  return <>
    <Field label="客户姓名" value={order?.customerName} /><Field label="联系电话" value={order?.customerPhone} />
    <Field label="客户地址" value={order?.customerAddress} wide />
    <label>经手账号<IdChoice label="经手账号" items={users} value={handler} select={setHandler} /></label>
    <input type="hidden" name="经手账号" value={users.find(user => user.id === handler)?.name || ""} />
    <input type="hidden" name="handlerId" value={handler} />
    <Field label="业务员" value={order?.salespersonName || ""} />
    <Pick label="订单来源" value={source} change={setSource} options={["线下", "线上"]} />
    {source === "线上" && <><Field label="平台名称" value={order?.platformName || ""} />
      <Field label="平台订单号" wide value={order?.platformOrderNo || ""} /></>}
    <Field label="订单备注" kind="note" value={order?.remark} />
  </>;
}

function customerInfo(data: FormData) {
  const sourceType = field(data, "订单来源") === "线上" ? "online" : "offline";
  const required = ["客户姓名", "联系电话", "客户地址", "经手账号", "业务员"];
  if (sourceType === "online") required.push("平台名称", "平台订单号");
  const missing = required.find(key => !field(data, key));
  if (missing) return `请补全${missing}`;
  return { customerName: field(data, "客户姓名"), customerPhone: field(data, "联系电话"), customerAddress: field(data, "客户地址"),
    handlerUserId: field(data, "handlerId"), salespersonName: field(data, "业务员"), sourceType,
    platformName: field(data, "平台名称"), platformOrderNo: field(data, "平台订单号"), remark: field(data, "订单备注") };
}

export function RentalOrderForm(props: Props) {
  return <DialogFlow><RentalFormLoader {...props} /></DialogFlow>;
}

function RentalFormLoader(props: Props) {
  const [initial, setInitial] = useState<{ catalog: RentalCatalog; machine?: SaleDevice }>();
  const catalog = useWorkspaceData<RentalCatalog>(initial ? null : rentals + "?resource=catalog");
  const machine = useWorkspaceData<Pick<SaleDesk, "items" | "rejected">>(!initial && props.initialId
    ? saleLookup("inventoryId", [props.initialId], true, stock.endpoint) : null);
  if (initial) return <Editor {...props} {...initial} />;
  const rejected = machine.data?.rejected[0]?.reason;
  if (catalog.data && (!props.initialId || machine.data?.items.length)) setInitial({ catalog: catalog.data, machine: machine.data?.items[0] });
  const problem = catalog.data ? machine : catalog;
  return <ActionDialog wide loading={problem.loading && !rejected} title={props.order ? props.order.rentalNo : "新增租赁"} onClose={props.close}>
    <RequestState retry={problem.retry} error={rejected || problem.error} />
  </ActionDialog>;
}

function newLine(item: SaleDevice): Line {
  return { item, price: "", deposit: "" };
}

function Editor({ order, catalog, edit, machine, saved, close }: Props & { catalog: RentalCatalog; machine?: SaleDevice }) {
  const [rows, setRows] = useState<Line[]>(machine ? [newLine(machine)] : []);
  const [unit, setUnit] = useState<BillingUnit>(order?.rentalType || "fixed");
  const [start, setStart] = useState(beijingDate);
  const [end, setEnd] = useState("");
  const [pending, setPending] = useState(0);
  const units = duration(start, end, unit);
  const factor = unit === "fixed" ? 1 : units;
  const rent = rows.reduce((total, row) => total + (cents(row.price) ?? 0) * factor, 0);
  const deposit = rows.reduce((total, row) => total + (cents(row.deposit) ?? 0), 0);
  const title = edit ? "编辑客户与订单" : order ? "追加设备" : "新增租赁";
  function add(items: SaleDevice[]) {
    setRows(previous => {
      const ids = new Set(previous.map(row => row.item.id));
      return [...previous, ...items.filter(item => !ids.has(item.id)).map(newLine)];
    });
  }
  function patch(id: string, values: Partial<Line>) {
    setRows(previous => previous.map(row => row.item.id === id ? { ...row, ...values } : row));
  }
  function prepare(data: FormData) {
    const info = order && !edit ? orderVersion(order) : customerInfo(data);
    if (typeof info === "string") return info;
    if (edit && order) return { action: "edit_order_info", ...orderVersion(order), ...info };
    if (!rows.length || rows.length > 100) return "请选择 1 至 100 台设备";
    if (!validDate(start) || !validDate(end) || end <= start || !factor) return "请核对起止日期，至少满足一个完整计费单位";
    const plan = order ? {} : paymentPlan(data);
    if (typeof plan === "string") return plan;
    for (const row of rows) {
      if ((cents(row.price) ?? 0) <= 0 || (cents(row.deposit || "0") ?? -1) < 0) return `请核对 ${row.item.sn} 的租金及押金`;
    }
    const items = rows.map(({ item, price, deposit }) => ({ inventoryId: item.id, expectedSn: item.sn,
      expectedWarehouseId: item.warehouseId, expectedConfig: item.config, deposit: deposit || "0",
      ...(unit === "fixed" ? { rentalTotalPrice: price } : { rentalUnitPrice: price }) }));
    return { ...info, ...plan, rentalType: unit, rentalStartDate: start, rentalEndDate: end, items };
  }
  return <OperationReview path={rentals} method={edit ? "PATCH" : "POST"} title={title} wide disabled={!!pending} prepare={prepare}
    saved={saved} close={close} confirm={edit ? "确认保存" : order ? "确认追加出库" : "确认租赁出库"} summary={<>
      {order && <div className="svc-brief"><strong>{order.rentalNo}</strong><span>{order.customerName} · {order.customerPhone}</span></div>}
      {!edit && <div className="svc-brief"><strong>本次 {rows.length} 台 · 租金 {money(rent / 100)}</strong>
        <span>押金 {money(deposit / 100)}{unit !== "fixed" && ` · ${units} ${unit === "day" ? "天" : "个月"}`}</span></div>}
    </>} beforeForm={!edit && <StockPicker scope={stock} warehouses={catalog.warehouses} selected={rows.map(row => row.item.id)} add={add}
      onPending={delta => setPending(value => value + delta)} />} review={data => <>
      {!edit && rows.map(({ item, price, deposit }) => <div key={item.id} className="trade-line"><span>{item.product}<small><CopyValue label="SN" value={item.sn} /> · {item.warehouseName}</small></span>
        <span>租金 {money((cents(price) || 0) * factor / 100)}<small>押金 {money(Number(deposit))}</small></span></div>)}
      <dl className="desk-summary">{Array.from(data).map(([label, value]) => label !== "handlerId" && !!value && <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>
    </>}>
    {!edit && <>
      <label>起租日<DateField label="起租日" name="起租日" value={start} onChange={setStart} /></label>
      <label>到期日<DateField label="到期日" name="到期日" value={end} onChange={setEnd} /></label>
      <label>计费方式<Choice name="计费方式" label="计费方式" options={Object.values(billingLabels)} value={billingLabels[unit]}
        disabled={!!order} onChange={value => {
          if (value === billingLabels[unit]) return;
          setRows(previous => previous.map(row => ({ ...row, price: "" })));
          setUnit((Object.keys(billingLabels) as BillingUnit[]).find(key => billingLabels[key] === value)!);
        }} /></label>
      {!order && <PaymentPlan />}
      <div className="desk-wide">
        {rows.length > 1 && <button className="svc-link" type="button" onClick={() => setRows(rows.map(row => ({ ...row, price: rows[0].price, deposit: rows[0].deposit })))}>
          沿用首台租金与押金</button>}
        {rows.map(({ item, price, deposit }) => <div key={item.id} className="desk-fields svc-costs">
          <strong>{item.product}<small><CopyValue label="SN" value={item.sn} /> · {item.warehouseName}</small></strong>
          <label>{unitPrice[unit]}（元）<input aria-label={`${item.sn} 租金`} inputMode="decimal" value={price} placeholder="0.00"
            onChange={event => patch(item.id, { price: event.target.value })} /></label>
          <label>押金（元）<input aria-label={`${item.sn} 押金`} inputMode="decimal" value={deposit} placeholder="0.00"
            onChange={event => patch(item.id, { deposit: event.target.value })} /></label>
          <button type="button" className="icon-button" aria-label={`移除 ${item.sn}`} onClick={() => setRows(rows.filter(row => row.item.id !== item.id))}><X size={16} /></button>
        </div>)}
      </div>
    </>}
    {(!order || edit) && <CustomerFields order={order} catalog={catalog} />}
  </OperationReview>;
}
