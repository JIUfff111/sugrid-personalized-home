import { useId, useState } from "react";
import { warehouseOptions } from "../original-home/inventory-totals";
import { ActionDialog } from "./WorkControls";
import { ListSearch } from "./ListTools";
import { Field, findText, Pick, ServiceReview, useSelection } from "./service-actions";
import { beijingDate, validDate } from "./business-time";
import { pendingDeposit, previewBalance, type BalanceChange, type Receipt, type RentalMachine, type RentalOrder } from "./service-rental-samples";
import { money } from "./sale-entry";
import { useInventoryPreview } from "./use-inventory-preview";

const text = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const validAmount = (value: string) => /^\d+(\.\d{1,2})?$/.test(value) && Number.isSafeInteger(Math.round(Number(value) * 100));

function customerError(data: FormData) {
  if (!["客户姓名", "联系电话", "客户地址"].every(key => text(data, key))) return "请填写客户姓名、联系电话和地址。";
  if (!text(data, "经手账号") || !text(data, "业务员")) return "请确认经手账号并填写业务员。";
  if (data.get("订单来源") === "线上" && (!text(data, "线上平台") || !text(data, "平台订单号"))) return "请填写线上平台和平台订单号。";
  return "";
}

function planError(data: FormData) {
  const date = data.get("约定收款日");
  if (data.get("收款约定") === "后结" && !date) return "后结订单请填写约定收款日。";
  return date && !validDate(date) ? "请填写有效的约定收款日。" : "";
}

function Customer({ order }: { order?: RentalOrder }) {
  const [source, setSource] = useState(order?.platform ? "线上" : "线下");
  return <>
    <Field label="客户姓名" value={order?.customer} /><Field label="联系电话" value={order?.phone} />
    <Field label="客户地址" value={order?.address} wide />
    <Pick label="经手账号" value={order?.handler} options={["陈晓", "王珂", "李宁", "许晴"]} />
    <Field label="业务员" value={order?.seller} />
    <Pick label="订单来源" value={source} change={setSource} options={["线下", "线上"]} />
    {source === "线上" && <><Field label="线上平台" value={order?.platform} /><Field label="平台订单号" value={order?.platformOrder} /></>}
    <Field label="备注" kind="note" />
    {order && <Field label="修改原因" wide />}
  </>;
}

function PaymentPlan({ order }: { order?: RentalOrder }) {
  const [plan, setPlan] = useState(order?.plan === "后结" ? "后结" : "预付");
  return <>
    <Pick label="收款约定" options={["预付", "后结"]} value={plan} change={setPlan} />
    <Field label={plan === "后结" ? "约定收款日（后结必填）" : "约定收款日"} name="约定收款日" kind="date" value={order?.collection} />
  </>;
}

export function RentalDraft({ order, deviceId, onClose }: { order?: RentalOrder; deviceId?: string; onClose: () => void }) {
  const devices = useInventoryPreview().filter(item => item.business.includes("rentals"));
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const initial = devices.find(item => item.code === deviceId);
  const { selected, toggle } = useSelection(initial ? [initial.sn] : []);
  const [billing, setBilling] = useState(order?.billing || "按日计费");
  const results = devices.filter(item => findText(query, item.code, item.model, item.sn, item.warehouse, item.spec));
  const [step, setStep] = useState(0);
  const formId = useId();
  const [review, setReview] = useState<[string, FormDataEntryValue][]>();
  const steps = order ? ["选择设备", "租期与费用"] : ["选择设备", "客户与租期", "逐机费用"];
  const last = steps.length - 1;
  const title = order ? "追加设备" : "新增租赁";
  function advance(data: FormData) {
    if (selected.length > 100) {
      setStep(0);
      setError("单次最多选择 100 台设备，请减少本次选择。");
      return;
    }
    if (!selected.length || selected.some(sn => !devices.some(item => item.sn === sn))) {
      setStep(0);
      setError("请重新选择可租设备。");
      return;
    }
    if (step > 0) {
      const start = text(data, "起租日");
      const end = text(data, "到期日");
      let message = order ? "" : customerError(data) || planError(data);
      if (!message && (!validDate(start) || !validDate(end) || end <= start)) message = "请填写有效租期，到期日应晚于起租日。";
      if (message) {
        setStep(1);
        setError(message);
        return;
      }
    }
    if (step < last) {
      setStep(step + 1);
      setError("");
      return;
    }
    for (const sn of selected) {
      const rent = text(data, `${sn} · ${billing}`);
      if (!validAmount(rent) || !Number(rent) || !validAmount(text(data, `${sn} · 押金`))) {
        setError(`请核对 ${sn} 的租金与押金，租金需大于 0，金额最多保留两位小数。`);
        return;
      }
    }
    setError("");
    setReview(Array.from(data));
  }
  const footer = review ? <>
    <button type="button" className="desk-secondary" onClick={() => setReview(undefined)}>继续编辑</button>
    <button type="button" className="button button-primary work-action" onClick={onClose}>结束预览</button>
  </> : <>
    {error && <p role="alert" className="svc-error">{error}</p>}
    <button type="button" className="desk-secondary" onClick={step ? () => { setStep(step - 1); setError(""); } : onClose}>{step ? "上一步" : "取消"}</button>
    <button type="submit" form={formId} disabled={!selected.length} className="button button-primary work-action">{step === last ? "核对信息" : `下一步 · ${steps[step + 1]}`}</button>
  </>;
  return <ActionDialog wide title={review ? `核对信息 · ${title}` : `${title} · ${steps[step]}`} onClose={onClose} footer={footer}>
    <div className="svc-brief">
    {order && <strong>{order.number} · {order.customer} · {order.plan} · {order.billing}</strong>}
    <span>已选 {selected.length} 台</span>
    </div>
    <form id={formId} autoComplete="off" hidden={!!review} onSubmit={event => {
      event.preventDefault();
      advance(new FormData(event.currentTarget));
    }}>
    <div className="work-tabs svc-steps" role="group" aria-label="租赁录入步骤">
      {steps.map((name, index) => <button key={name} type="button" disabled={index > step} aria-pressed={step === index}
        onClick={() => { setStep(index); setError(""); }}>{name}</button>)}
    </div>
    <div hidden={step !== 0}>
      <div className="svc-search"><ListSearch value={query} change={setQuery} placeholder="搜索设备、仓库、编号或 SN" /></div>
      {deviceId && !initial && <p className="desk-note">未找到这台在库设备，请重新选择。</p>}
      <div className="svc-picks">
        {results.map(item => <label key={item.sn}>
          <input type="checkbox" className="desk-check" checked={selected.includes(item.sn)} onChange={() => toggle(item.sn)} />
          <span>{item.model}<small>{item.sn} · {item.spec}</small></span><small>{item.warehouse}</small>
        </label>)}
        {!results.length && <p className="desk-note">没有匹配的在库设备。</p>}
      </div>
    </div>
    <div hidden={step !== 1}>
      <div className="desk-fields svc-fields">
        {!order && <Customer />}
        <Field label="起租日" kind="date" /><Field label="到期日" kind="date" />
        {!order && <><Pick label="计费方式" value={billing} options={["按日计费", "按月计费", "固定租金"]} change={setBilling} /><PaymentPlan /></>}
      </div>
    </div>
    <div hidden={step !== last}>
      {selected.map(sn => <div key={sn} className="desk-fields svc-costs">
        <strong>{devices.find(item => item.sn === sn)?.model}<small>{sn}</small></strong>
        <Field label={billing === "固定租金" ? "租金" : "租金单价"} name={`${sn} · ${billing}`} kind="money" />
        <Field label="押金" name={`${sn} · 押金`} kind="money" value="0" />
        <button type="button" className="svc-link" aria-label={`移除 ${sn}`} onClick={() => toggle(sn)}>移除</button>
      </div>)}
      {!selected.length && <button type="button" className="svc-link" onClick={() => setStep(0)}>请先选择在库设备</button>}
    </div>
    </form>
    {review && <>
      <dl className="desk-summary">{review.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value).trim() || "未填写"}</dd></div>)}</dl>
      <p className="desk-note" role="status">本次仅核对演示内容，结束预览后清除填写信息。</p>
    </>}
  </ActionDialog>;
}

export type OrderAction = "追加设备" | "编辑客户信息" | "更正租期与租金" | "登记续租" | "确认归还" | "租赁转买断" | "撤销买断" | "异常跟进"
  | "编辑收款约定" | "登记收款" | "登记退款" | "处理押金" | "登记租金调整" | "冲正流水";

function Corrections({ order, machines }: { order: RentalOrder; machines: RentalMachine[] }) {
  const [mode, setMode] = useState("更正租期");
  const { selected, toggle } = useSelection([]);
  return <>
    <div className="work-tabs desk-wide" role="group" aria-label="更正内容">
      {["更正租期", "更正租金"].map(label => <button key={label} type="button" aria-pressed={mode === label}
        onClick={() => setMode(label)}>{label}</button>)}
    </div>
    {mode === "更正租金" && order.payment === "租金已结清" ? <p className="desk-wide desk-note">租金已结清，请在「收款与结算」登记租金调整。</p> : machines.map(item => {
      const periods = [{ name: "原租期", start: item.start, end: item.renewal?.originalEnd || item.end, rent: item.renewal?.originalRent || item.rent }];
      if (item.renewal) periods.push({ name: "续租", start: item.renewal.start, end: item.end, rent: item.renewal.rent });
      return periods.map(period => {
        const id = `${item.sn} · ${period.name}`;
        return <div className="desk-wide" key={id}>
          <label className="svc-checkbox"><input className="desk-check" type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
            {id} · {period.start} 至 {period.end} · ¥{period.rent}</label>
          <fieldset className="desk-fields" disabled={!selected.includes(id)} hidden={!selected.includes(id)}>
            {mode === "更正租期" ? <><Field label="新起租日" name={`${id} 起租日`} kind="date" value={period.start} />
              <Field label="新到期日" name={`${id} 到期日`} kind="date" value={period.end} /></>
              : <Field label="新租金" name={`${id} 租金`} kind="money" value={period.rent} />}
          </fieldset>
        </div>;
      });
    })}
    <Field label="更正原因" kind="note" />
  </>;
}

function Renewal({ machines }: { machines: RentalMachine[] }) {
  const [pricing, setPricing] = useState("沿用原单价");
  return <>
    <Field label="新到期日" kind="date" />
    <Pick label="续租价格" options={["沿用原单价", "指定单价", "约定本次总额"]} change={setPricing} />
    {machines.map(item => <div key={item.sn} className="desk-wide desk-fields svc-costs">
      <strong>{item.sn}<small>到期 {item.end} · 押金 ¥{item.deposit}</small></strong>
      {pricing !== "沿用原单价" && <Field label={pricing} name={`${item.sn} · ${pricing}`} kind="money" />}
      <Field label="押金调整" name={`${item.sn} · 押金调整`} value="0" kind="money" />
    </div>)}
    <Field label="押金调整原因" wide /><Field label="续租说明" kind="note" />
  </>;
}

function Buyout({ order, machine }: { order: RentalOrder; machine: RentalMachine }) {
  return <>
    <Field label="买断方" value={order.customer} /><Field label="买断来源" value="原租赁客户" />
    <Field label="买断日期" kind="date" value={beijingDate()} /><Field label="买断金额" kind="money" /><Field label="销售单号" wide />
    <h3 className="desk-wide">分配原押金 ¥{machine.deposit}</h3>
    <Field label="押金退还" kind="money" /><Field label="抵扣买断款" kind="money" /><Field label="押金留存" kind="money" />
    <Field label="结算调整" kind="money" /><Field label="结算说明" kind="note" />
  </>;
}

function depositError(data: FormData, total: number, appliedField: string) {
  const amounts = ["押金退还", appliedField, "押金留存"].map(key => text(data, key) || "0");
  if (!amounts.every(validAmount)) return "请填写有效的押金分配金额，最多保留两位小数。";
  const sum = amounts.reduce((value, amount) => value + Math.round(Number(amount) * 100), 0);
  return sum === Math.round(total * 100) ? "" : `押金退还、抵扣和留存合计应为 ${money(total)}。`;
}

function renewalError(data: FormData, machines: RentalMachine[]) {
  const end = text(data, "新到期日");
  if (!validDate(end)) return "请填写本次续租的到期日。";
  const pricing = text(data, "续租价格");
  for (const item of machines) {
    if (end <= item.end) return `${item.sn} 的新到期日应晚于 ${item.end}。`;
    if (pricing !== "沿用原单价") {
      const amount = text(data, `${item.sn} · ${pricing}`);
      if (!validAmount(amount)) return `请填写 ${item.sn} 的有效续租金额。`;
      if (Number(amount) === 0 && !text(data, "续租说明")) return "零元续租请填写续租说明。";
    }
    const delta = text(data, `${item.sn} · 押金调整`) || "0";
    if (!validAmount(delta.replace(/^-/, "")) || Number(delta) < -Number(item.deposit)) return `请核对 ${item.sn} 的押金调整金额。`;
    if (Number(delta) && !text(data, "押金调整原因")) return "请填写押金调整原因。";
  }
  return "";
}

function settlementError(action: OrderAction, data: FormData, order: RentalOrder, receipt?: Receipt) {
  if (action === "冲正流水") {
    if (!text(data, "冲正原因")) return "请填写冲正原因。";
    if (!receipt?.reversal) return "请选择可冲正的流水。";
    const next = previewBalance(order, receipt.reversal);
    if (next.received < 0 || next.rent < 0) return "冲正后金额将小于零，请先核对后续流水。";
    return "";
  }
  const date = text(data, "发生日期");
  if (!validDate(date) || date > beijingDate()) return "请填写有效的发生日期，最晚为今天。";
  if (action === "处理押金") {
    if (Number(data.get("押金抵租金")) > (order.outstanding || 0)) return "押金抵租金不能超过待收租金。";
    return depositError(data, pendingDeposit(order), "押金抵租金");
  }
  if (action === "登记租金调整") {
    const amount = text(data, "租金调整额");
    if (!validAmount(amount.replace(/^-/, "")) || !Number(amount) || Number(amount) < -order.rent) return "请填写有效的非零调整额，减免不能超过约定租金。";
    return text(data, "原因或说明") ? "" : "请填写租金调整原因。";
  }
  const payment = action === "登记收款";
  const amount = text(data, payment ? "本次实收" : "本次实退");
  const limit = payment ? order.outstanding : order.refund;
  if (!validAmount(amount) || !Number(amount)) return "请填写有效金额，最多保留两位小数。";
  if (!limit || Number(amount) > limit) return `本次${payment ? "待收" : "待退"}为 ${money(limit || 0)}，请核对金额。`;
  if (!payment && !text(data, "原因或说明")) return "请填写退款原因。";
  return "";
}

export function balanceChange(action: OrderAction, data: FormData, receipt?: Receipt): BalanceChange | undefined {
  switch (action) {
    case "登记收款": return { received: Number(data.get("本次实收")) };
    case "登记退款": return { received: -Number(data.get("本次实退")) };
    case "登记租金调整": return { rent: Number(data.get("租金调整额")) };
    case "处理押金": {
      const received = Number(data.get("押金抵租金"));
      return { received, depositStatus: received || Number(data.get("押金留存")) ? "已处理" : "已退还" };
    }
    case "冲正流水": return receipt?.reversal;
  }
}

export function RentalAction({ order, action, machines, receipt, onClose, onFinish }: {
  order: RentalOrder; action: OrderAction; machines: RentalMachine[]; receipt?: Receipt; onClose: () => void; onFinish: (data: FormData) => void;
}) {
  if (action === "追加设备") return <RentalDraft order={order} onClose={onClose} />;
  const perMachine = ["登记续租", "确认归还", "租赁转买断", "撤销买断", "异常跟进", "更正租期与租金"].includes(action);
  const count = order.machines.filter(item => item.status === "租赁中").length;
  const buyout = machines[0]?.buyout;
  const summary = <div className="svc-brief">
    <strong>{order.customer} · {order.number}</strong>
    {perMachine ? <span>{machines.map(item => item.sn).join("、")} · {machines.length} 台</span>
      : <span>应收 {money(order.rent)} · {order.payment} · {order.plan}</span>}
    {action === "确认归还" && <span>{machines.length === count ? "全部在租设备归还" : "按所选设备逐台核对"}</span>}
    {action === "撤销买断" && buyout && <span>{buyout.number} · 买断 {money(buyout.price)} · 抵扣押金 {money(buyout.applied)}，已收付款需另行核对。</span>}
    {action === "处理押金" && <span>本次待分配 {money(pendingDeposit(order))}</span>}
    {receipt && <span>原流水 · {receipt.date} · {receipt.text} · {receipt.actor}</span>}
  </div>;
  function preview(data: FormData) {
    if (action === "登记收款" && order.outstanding) {
      const next = previewBalance(order, { received: Number(data.get("本次实收")) });
      return <p className="svc-result">本次前待收 {money(order.outstanding)} · 收款后预计剩余 {money(next.outstanding || 0)} · {next.settlement || next.payment}</p>;
    }
    const change = balanceChange(action, data, receipt);
    if (change) {
      const next = previewBalance(order, change);
      return <p className="svc-result">{action === "冲正流水" ? "冲正后" : "登记后"} · {next.settlement || "租赁中"} · 已收租金 {money(next.received)}
        {next.refund ? ` · 待退租金 ${money(next.refund)}` : ` · 待收租金 ${money(next.outstanding || 0)}`}
        {` · 押金 ${money(next.deposit)}`}{next.depositStatus && ` · ${next.depositStatus}`}</p>;
    }
    if (action === "确认归还") return <p className="svc-result">归还 {machines.length} 台 · 剩余在租 {count - machines.length} 台</p>;
    if (action === "租赁转买断") return <p className="svc-result">买断 1 台 · 剩余在租 {count - 1} 台</p>;
  }
  return <ServiceReview title={action} wide={perMachine || action === "编辑客户信息"} onClose={onClose} summary={summary}
    result={preview} check={data => {
      if (action === "编辑收款约定") return planError(data);
      if (action === "编辑客户信息") return customerError(data) || (text(data, "修改原因") ? "" : "请填写修改原因。");
      if (action === "登记续租") return renewalError(data, machines);
      if (action === "确认归还" || action === "租赁转买断") {
        const label = action === "确认归还" ? "归还日期" : "买断日期";
        const date = text(data, label);
        if (!validDate(date) || date > beijingDate() || machines.some(item => date < item.start)) return `${label}应在起租日至今天之间。`;
        if (action === "确认归还") return data.get("实际接收仓库") ? "" : "请选择实际接收仓库。";
        if (!text(data, "买断方") || !text(data, "买断来源")) return "请填写买断方和买断来源。";
        if (!text(data, "销售单号")) return "请填写买断关联的销售单号。";
        const adjustment = text(data, "结算调整");
        if (adjustment && (!validAmount(adjustment.replace(/^-/, "")) || Number(adjustment) < -order.rent)) return "请核对结算调整金额。";
        if (!validAmount(text(data, "买断金额"))) return "请填写有效的买断金额。";
        if ((!Number(data.get("买断金额")) || Number(data.get("押金留存")) || Number(data.get("结算调整"))) && !text(data, "结算说明")) return "请填写结算说明。";
        return depositError(data, Number(machines[0].deposit), "抵扣买断款");
      }
      if (action === "撤销买断") return text(data, "撤销原因") ? "" : "请填写撤销原因。";
      if (action === "异常跟进") return text(data, "跟进内容") ? "" : "请填写跟进内容。";
      if (action === "更正租期与租金") {
        if (!Array.from(data.keys()).some(key => key.includes(" · "))) return "请先选择要更正的租期。";
        return text(data, "更正原因") ? "" : "请填写更正原因。";
      }
      return settlementError(action, data, order, receipt);
    }} onFinish={["更正租期与租金", "异常跟进"].includes(action) ? undefined : onFinish}>
    <div className="desk-fields svc-fields">
      {action === "编辑客户信息" && <Customer order={order} />}
      {action === "更正租期与租金" && <Corrections order={order} machines={machines} />}
      {action === "登记续租" && <Renewal machines={machines} />}
      {action === "确认归还" && <>
        <Field label="归还日期" kind="date" value={beijingDate()} /><Pick label="归还方式" options={["正常归还", "维修归还", "其他"]} />
        <Pick label="实际接收仓库" options={warehouseOptions} value="" /><Field label="归还备注" kind="note" />
      </>}
      {action === "租赁转买断" && <Buyout order={order} machine={machines[0]} />}
      {action === "撤销买断" && <Field label="撤销原因" kind="note" />}
      {action === "异常跟进" && <Field label="跟进内容" kind="note" />}
      {action === "编辑收款约定" && <PaymentPlan order={order} />}
      {["登记收款", "登记退款", "处理押金", "登记租金调整"].includes(action) && <Field label="发生日期" kind="date" value={beijingDate()} />}
      {action === "登记收款" && <Field label="本次实收" kind="money" value={order.outstanding?.toString()} />}
      {action === "登记退款" && <Field label="本次实退" kind="money" value={order.refund?.toString()} />}
      {action === "登记租金调整" && <Field label="租金调整额" kind="money" placeholder="补收填正数，减免填负数" />}
      {action === "处理押金" && <><Field label="押金退还" kind="money" /><Field label="押金抵租金" kind="money" /><Field label="押金留存" kind="money" /></>}
      {["登记收款", "登记退款", "处理押金", "登记租金调整", "冲正流水"].includes(action) && <Field label={receipt ? "冲正原因" : "原因或说明"} kind="note" />}
    </div>
  </ServiceReview>;
}
