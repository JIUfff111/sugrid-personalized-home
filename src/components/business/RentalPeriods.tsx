import { useState } from "react";
import type { RentalMachine, RentalOrder } from "@/modules/rentals/read";
import { billingLabels, cents, duration, priceLabels, shift, type BillingUnit, type Period, type PriceMode } from "@/modules/rentals/terms";
import { validDate } from "./business-time";
import { CopyValue } from "./CopyValue";
import { DateField } from "./DateField";
import { field, OperationReview } from "./OperationReview";
import { orderVersion, rentals, type RentalCallbacks } from "./RentalOrderForm";
import { Field } from "./service-actions";
import { money } from "./sale-entry";
import { Choice } from "./WorkControls";

type Props = RentalCallbacks & { order: RentalOrder; machines: RentalMachine[] };
const units = Object.keys(billingLabels) as BillingUnit[];
const prices = Object.keys(priceLabels) as PriceMode[];
const prefix = (row: RentalMachine) => `${row.sn}（${row.rentalNo}）`;

function RenewalLine({ machine }: { machine: RentalMachine }) {
  const [unit, setUnit] = useState(machine.rentalType || "fixed");
  const [mode, setMode] = useState<PriceMode>(unit === "fixed" ? "custom_total" : "original_unit");
  const [end, setEnd] = useState("");
  const [raw, setRaw] = useState("");
  const allowed = prices.filter(value => unit === "fixed" ? value === "custom_total" : value !== "original_unit" || machine.rentalType !== "fixed");
  const rate = mode === "original_unit" ? String(machine.rentalUnitPrice) : raw;
  const count = duration(machine.rentalEndDate, end, unit);
  const subtotal = (cents(rate) || 0) * (mode === "custom_total" ? 1 : count);
  const label = (key: string) => `${prefix(machine)} · ${key}`;
  return <>
    <div className="svc-route desk-wide"><strong>{machine.model} · <CopyValue label="SN" value={machine.sn} /></strong>
      <span>原到期 {machine.rentalEndDate} · 押金 {money(machine.deposit)}</span></div>
    <label>本次计费<Choice label={label("计费方式")} name={label("计费方式")} options={Object.values(billingLabels)} value={billingLabels[unit]}
      onChange={value => {
        const next = units.find(key => billingLabels[key] === value)!;
        if (next !== unit) setRaw("");
        setUnit(next);
        if (next === "fixed") setMode("custom_total");
      }} /></label>
    <label>新到期日<DateField name={label("新到期日")} label={label("新到期日")} value={end} onChange={setEnd} /></label>
    <label>续租价格<Choice label={label("定价")} name={label("定价")} options={allowed.map(value => priceLabels[value])} value={priceLabels[mode]}
      onChange={value => {
        if (value !== priceLabels[mode]) setRaw("");
        setMode(prices.find(key => priceLabels[key] === value)!);
      }} /></label>
    <label>{mode === "custom_total" ? "本次总额" : "单价"}（元）<input inputMode="decimal" name={label("价格")} aria-label={label("价格")}
      readOnly={mode === "original_unit"} value={rate} onChange={event => setRaw(event.target.value)} /></label>
    <Field label="押金增减（退还填负数）" name={label("押金增减")} kind="money" />
    <Field label="押金调整原因" name={label("押金调整原因")} />
    <Field label="续租备注" placeholder="零元续租需说明原因" name={label("备注")} wide />
    <p className="desk-wide desk-note">本次租金 {money(subtotal / 100)}{unit !== "fixed" && ` · ${count} ${unit === "day" ? "天" : "个月"}`}</p>
  </>;
}

function renewal(data: FormData, machine: RentalMachine) {
  const value = (key: string) => field(data, `${prefix(machine)} · ${key}`);
  const billingUnit = units.find(key => billingLabels[key] === value("计费方式"));
  const priceMode = prices.find(key => priceLabels[key] === value("定价"));
  const expectedPreviousEndDate = machine.rentalEndDate;
  const newEndDate = value("新到期日");
  const note = value("备注");
  const depositChangeReason = value("押金调整原因");
  const depositDelta = value("押金增减") || "0";
  const delta = cents(depositDelta);
  const rate = cents(value("价格"));
  if (!billingUnit || !priceMode || !validDate(newEndDate) || newEndDate <= expectedPreviousEndDate ||
    (billingUnit !== "fixed" && !duration(expectedPreviousEndDate, newEndDate, billingUnit))) return `请核对 ${machine.sn} 的新到期日`;
  if (rate == null || rate < 0 || (!rate && !note)) return `请核对 ${machine.sn} 的续租价格，零租金需说明原因`;
  if (delta == null || delta < -Math.round(machine.deposit * 100) || (delta && !depositChangeReason)) return `请核对 ${machine.sn} 的押金增减和原因`;
  return { rentalId: machine.id, expectedPreviousEndDate, newEndDate, billingUnit, priceMode,
    ...(priceMode === "custom_total" ? { totalAmount: rate / 100 } : { unitPrice: rate / 100 }), depositDelta, depositChangeReason, note };
}

export function RenewForm({ order, machines, ...props }: Props) {
  function prepare(data: FormData) {
    const items = machines.map(item => renewal(data, item));
    const error = items.find(row => typeof row === "string");
    if (error) return error;
    return { ...orderVersion(order), action: "renew_batch", items };
  }
  return <OperationReview {...props} path={rentals} method="PATCH" title="登记续租" wide prepare={prepare}
    summary={<div className="svc-brief"><strong>{order.rentalNo} · {machines.length} 台</strong><span>续期从各机原到期日次日开始</span></div>}
    review={data => <>{machines.map(item => {
      const row = renewal(data, item);
      if (typeof row === "string") return null;
      const charge = "totalAmount" in row ? row.totalAmount : row.unitPrice * duration(item.rentalEndDate, row.newEndDate, row.billingUnit);
      return <div key={item.id} className="trade-line"><span><CopyValue label="SN" value={item.sn} /> · {billingLabels[row.billingUnit]} · {priceLabels[row.priceMode]}
        <small>{shift(item.rentalEndDate, 1)} 至 {row.newEndDate}　{row.note}</small></span>
        <span>续租 {money(charge)}<small>押金 {money(item.deposit)} → {money(item.deposit + Number(row.depositDelta))} {row.depositChangeReason}</small></span>
      </div>;
    })}</>}>
    {machines.map(item => <RenewalLine key={item.id} machine={item} />)}
  </OperationReview>;
}

function rateKey(period: Period) {
  return period.billingUnit === "fixed" || period.priceMode === "custom_total" ? "totalAmount" : "unitPrice";
}

function edits(data: FormData, machines: RentalMachine[]) {
  return machines.flatMap(item => item.periods.flatMap((period, index) => {
    const label = `${prefix(item)} · ${index ? `续租 ${index}` : "首期"}`;
    const startDate = field(data, label + " 开始");
    const endDate = field(data, label + " 结束");
    const key = rateKey(period);
    const price = field(data, label + " 价格");
    if (startDate === period.startDate && endDate === period.endDate && price === String(period[key])) return [];
    return [{ label, rentalId: item.id, renewalId: period.renewalId, expected: period, changes: { startDate, endDate, [key]: price }, price }];
  }));
}

export function CorrectionForm({ order, machines, ...props }: Props) {
  function prepare(data: FormData) {
    const changes = edits(data, machines);
    if (!changes.length || changes.length > 100) return "每次可更正 1 至 100 期";
    const reason = field(data, "更正原因");
    if (!reason) return "请填写更正原因";
    const items = [];
    for (const row of changes) {
      const { startDate, endDate } = row.changes;
      const rate = cents(row.price);
      if (!validDate(startDate) || !validDate(endDate) || (row.renewalId ? endDate < startDate : endDate <= startDate)
        || rate === null || rate < 0 || (!row.renewalId && !rate)) return `请核对 ${row.label} 的日期与价格`;
      items.push({ rentalId: row.rentalId, renewalId: row.renewalId, expected: row.expected, changes: row.changes });
    }
    return { ...orderVersion(order), action: "correct_periods", reason, items };
  }
  return <OperationReview {...props} path={rentals} method="PATCH" title="更正租期与租金" wide prepare={prepare}
    summary={<div className="svc-brief"><strong>{order.rentalNo}</strong><span>相邻租期须连续，结清后请通过租金调整改价。</span></div>}
    review={data => <>{edits(data, machines).map(({ expected, changes, price, label }) => <div key={label} className="trade-line">
      <span>{label}<small>{expected.startDate} 至 {expected.endDate} → {changes.startDate} 至 {changes.endDate}</small></span>
      <span>{rateKey(expected) === "totalAmount" ? "总额" : "单价"} {money(expected[rateKey(expected)])} → {money(Number(price))}</span>
    </div>)}<p className="desk-note">更正原因　{field(data, "更正原因")}</p></>}>
    {machines.map(item => <div className="desk-wide" key={item.id}>
      <h3>{item.model} · <CopyValue label="SN" value={item.sn} /></h3>
      {item.periods.map((period, index) => {
        const name = index ? `续租 ${index}` : "首期";
        const label = `${prefix(item)} · ${name}`;
        const key = rateKey(period);
        return <div className="desk-fields rental-term" key={period.renewalId || "initial"}>
          <Field label={name + "开始"} name={label + " 开始"} kind="date" value={period.startDate} />
          <Field label="结束日期" name={label + " 结束"} kind="date" value={period.endDate} />
          <Field label={key === "totalAmount" ? "租金总额" : billingLabels[period.billingUnit] + "单价"} name={label + " 价格"} kind="money" value={String(period[key])} />
        </div>;
      })}
    </div>)}
    <Field label="更正原因" kind="note" />
  </OperationReview>;
}
