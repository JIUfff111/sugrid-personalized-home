import { useState } from "react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { ActionDialog } from "./WorkControls";
import { Filter, MissingRecord, Results, Toolbar, useDesk, useSelection } from "./service-actions";
import { balanceChange, RentalAction, RentalDraft, type OrderAction } from "./service-rental-forms";
import { beijingDate } from "./business-time";
import { dueLabel, pendingDeposit, previewBalance, type Receipt, type RentalMachine, type RentalOrder } from "./service-rental-samples";
import { updateRentalPreview, useRentalOrders } from "./use-rental-preview";
import { money } from "./sale-data";

type OpenAction = (name: OrderAction, receipt?: Receipt) => void;

function Settlement({ order, open }: { order: RentalOrder; open: OpenAction }) {
  return <>
    <dl className="svc-summary">
      <div><dt>收款约定</dt><dd>{order.plan} {order.collection}</dd></div>
      <div><dt>约定租金</dt><dd>{money(order.rent)}</dd></div>
      <div><dt>已收租金</dt><dd>{order.plan === "待核对" ? "待核对" : money(order.received)}</dd></div>
      <div><dt>押金合计</dt><dd>{money(order.deposit)}{order.depositStatus && order.depositStatus !== "待处理" && ` · ${order.depositStatus}`}</dd></div>
      {order.depositStatus === "待处理" && <div><dt>待处理押金</dt><dd>{money(pendingDeposit(order))}</dd></div>}
      {order.outstanding && <div><dt>待收租金</dt><dd>{money(order.outstanding)}</dd></div>}
      {order.refund && <div><dt>待退租金</dt><dd>{money(order.refund)}</dd></div>}
    </dl>
    {order.plan === "待核对" && <p className="desk-note">历史订单，请先核对原收款约定。</p>}
    <div className="desk-actions svc-buttons">
      {order.outstanding && <button className="button button-primary work-action" onClick={() => open("登记收款")}>登记收款</button>}
      {order.refund && <button className="button button-primary work-action" onClick={() => open("登记退款")}>登记退款</button>}
      {order.depositStatus === "待处理" && order.plan !== "待核对" && <button className="desk-secondary" onClick={() => open("处理押金")}>处理押金</button>}
      <button className="desk-secondary" onClick={() => open("编辑收款约定")}>编辑收款约定</button>
      {order.plan !== "待核对" && <button className="desk-secondary" onClick={() => open("登记租金调整")}>登记租金调整</button>}
    </div>
    <h3 className="svc-subhead">结算流水</h3>
    {!order.entries.length && <p className="desk-note">暂无流水</p>}
    {order.entries.map((entry, index) => <div key={`${entry.date}-${index}`} className="svc-line">
      <span>{entry.date}</span><strong>{entry.text}</strong><span>{entry.actor}</span>
      {entry.reversal && <button className="svc-link" onClick={() => open("冲正流水", entry)}>冲正</button>}
    </div>)}
  </>;
}

function RentalDetail({ order, sn, panel, close }: { order: RentalOrder; sn?: string; panel: string; close: () => void }) {
  const [tab, setTab] = useState(panel || (!sn && order.settlement && order.settlement !== "订单完结" ? "收款与结算" : "租赁设备"));
  const [action, setAction] = useState<{ name: OrderAction; receipt?: Receipt; returnAll?: boolean }>();
  const open: OpenAction = (name, receipt) => setAction({ name, receipt });
  const active = order.machines.filter(machine => machine.status === "租赁中");
  const visibleMachines = sn ? order.machines.filter(machine => machine.sn === sn) : order.machines;
  const { selected, toggle, setSelected } = useSelection(sn ? [sn] : []);
  const picked = order.machines.filter(machine => selected.includes(machine.sn));
  const targets = action?.returnAll ? active : picked;
  const renting = !!picked.length && picked.every(machine => machine.status === "租赁中");
  const single = picked.length === 1;
  const customer = <dl className="svc-summary">
    <div><dt>客户</dt><dd>{order.customer}</dd></div><div><dt>联系电话</dt><dd>{order.phone}</dd></div>
    <div><dt>客户地址</dt><dd>{order.address}</dd></div><div><dt>经手人 / 业务员</dt><dd>{order.handler} / {order.seller}</dd></div>
    <div><dt>来源</dt><dd>{order.platform || "线下"}</dd></div>
    {order.platformOrder && <div><dt>平台订单号</dt><dd>{order.platformOrder}</dd></div>}
  </dl>;
  function finish(data: FormData) {
    if (!action) return;
    const text = (name: string) => String(data.get(name) || "").trim();
    const next = { ...order };
    const { name, receipt } = action;
    const change = balanceChange(name, data, receipt);
    if (change) {
      const source = name === "冲正流水" ? receipt : undefined;
      const entries = order.entries.map(row => row === source ? { ...row, text: `${row.text} · 已冲正`, reversal: undefined } : row);
      const entry: Receipt = { date: text("发生日期") || beijingDate(), actor: order.handler, text: name };
      if (source) entry.text = `冲正 ${source.text} · ${text("冲正原因")}`;
      else if (name === "处理押金") {
        entry.text = ["押金退还", "押金抵租金", "押金留存"].filter(key => Number(data.get(key)))
          .map(key => `${key} ${money(Number(data.get(key)))}`).join(" · ");
        entry.reversal = { depositStatus: "待处理", received: -(change.received || 0) };
      } else if (change.rent) {
        entry.text = `租金调整 ${money(change.rent)} · ${text("原因或说明")}`;
        entry.reversal = { rent: -change.rent };
      } else if (change.received) {
        entry.text = `${change.received > 0 ? "收款" : "退款"} ${money(Math.abs(change.received))}`;
        entry.reversal = { received: -change.received };
      }
      next.entries = [entry, ...entries];
    } else if (name === "编辑客户信息") {
      next.customer = text("客户姓名");
      next.phone = text("联系电话");
      next.address = text("客户地址");
      next.seller = text("业务员");
      next.handler = text("经手账号");
      next.platform = text("线上平台");
      next.platformOrder = text("平台订单号");
    } else if (name === "编辑收款约定") {
      next.plan = text("收款约定") === "后结" ? "后结" : "预付";
      next.collection = text("约定收款日");
    } else {
      next.machines = order.machines.map(item => {
        if (!targets.includes(item)) return item;
        const machine: RentalMachine = { ...item, preview: true, due: undefined };
        if (name === "确认归还") {
          machine.warehouse = text("实际接收仓库");
          machine.actualEnd = text("归还日期");
          machine.status = "已归还";
        } else if (name === "登记续租") {
          machine.end = text("新到期日");
          machine.due = dueLabel(machine.end);
          const delta = Number(text(`${item.sn} · 押金调整`));
          machine.deposit = String(Math.round((Number(item.deposit) + delta) * 100) / 100);
          next.deposit = Math.round((next.deposit + delta) * 100) / 100;
        } else if (name === "租赁转买断") {
          machine.status = "已买断";
          machine.actualEnd = text("买断日期");
          machine.buyout = { number: text("销售单号"), price: Number(text("买断金额")), applied: Number(text("抵扣买断款")), adjustment: Number(text("结算调整")) };
        } else if (name === "撤销买断") {
          machine.status = "租赁中";
          machine.due = dueLabel(item.end);
          machine.actualEnd = undefined;
          machine.buyout = undefined;
        }
        return machine;
      });
      const ended = !next.machines.some(machine => machine.status === "租赁中");
      next.settlement = ended ? "结束待结算" : undefined;
      if (ended) {
        const held = next.machines.some(item => item.status === "已归还" && Number(item.deposit));
        const applied = next.machines.some(item => item.buyout?.applied);
        next.depositStatus = held ? "待处理" : applied ? "已抵买断款" : "已处理";
      } else if (name === "撤销买断") next.depositStatus = undefined;
      if (name === "确认归还") setSelected([]);
    }
    const adjustment = name === "撤销买断" ? -(targets[0].buyout?.adjustment ?? 0) : Number(text("结算调整"));
    updateRentalPreview(order, previewBalance(next, change ?? { rent: adjustment }));
    setAction(undefined);
  }
  if (action) return <RentalAction order={order} machines={targets} action={action.name} receipt={action.receipt} onFinish={finish} onClose={() => setAction(undefined)} />;
  return <ActionDialog wide title={`${order.number} · ${order.customer}`} onClose={close}>
    {order.preview && <p className="svc-result" role="status">演示结果已更新，刷新页面后恢复示例数据。</p>}
    <div className="svc-brief"><span>{sn ? `当前设备 ${sn} · ` : ""}整单 {order.machines.length} 台 · {order.billing} · {money(order.rent)}</span>
      <strong>{order.settlement || `租赁中 ${active.length} 台 · ${order.payment}`}</strong></div>
    <div className="work-tabs svc-steps" role="group" aria-label="订单详情">
      {["租赁设备", "收款与结算", "客户与经办"].map(label => <button type="button" key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>{label}</button>)}
    </div>
    {tab === "收款与结算" && <Settlement order={order} open={open} />}
    {tab === "客户与经办" && <>{customer}<button className="desk-secondary" onClick={() => open("编辑客户信息")}>编辑客户信息</button></>}
    {tab === "租赁设备" && <>
      <div className="svc-line">
        <strong>已选 {picked.length} 台</strong>
        {sn && <IntentLink className="svc-link" href={entryHref("rental", { orderKey: `order:${order.number}` })}>查看整单</IntentLink>}
        {!sn && active.length > 1 && <button className="svc-link" onClick={() => setSelected(active.map(item => item.sn))}>全选在租</button>}
        {!sn && !!active.length && order.machines.length > 1 && <button className="svc-link" onClick={() => setAction({ name: "确认归还", returnAll: true })}>全部剩余归还 · {active.length} 台</button>}
        {!sn && !!active.length && <button className="svc-link" onClick={() => open("追加设备")}>追加设备</button>}
      </div>
      {visibleMachines.map(machine => <div className="svc-machine" key={machine.sn}>
        <label className="svc-checkbox"><input type="checkbox" className="desk-check" checked={selected.includes(machine.sn)} onChange={() => toggle(machine.sn)} />
          <span>{machine.model}<small>{machine.sn} · {machine.warehouse}</small></span></label>
        <span>{machine.start} 至 {machine.end}<small>租金 ¥{machine.rent} · 押金 ¥{machine.deposit}</small></span>
        <span>{machine.status}<small>{machine.actualEnd || machine.due}</small>
          {machine.buyout && <small>{money(machine.buyout.price)} · 抵扣押金 {money(machine.buyout.applied)}</small>}
        </span>
        {(machine.code || machine.buyout?.number) && <span>
          {machine.code && <IntentLink className="svc-link" href={entryHref("history", { inventoryId: machine.code })}>库存流转</IntentLink>}
          {machine.buyout?.number && <IntentLink className="svc-link" href={entryHref("records", { search: machine.buyout.number })}>买断销售单</IntentLink>}
        </span>}
      </div>)}
      <div className="desk-actions svc-buttons">
        {visibleMachines.some(item => item.status === "租赁中") && <>
          <button className="button button-primary work-action" disabled={!renting || picked.length > 50} onClick={() => open("登记续租")}>登记续租</button>
          <button className="desk-secondary" disabled={!renting || !single} onClick={() => open("确认归还")}>确认归还{renting && single && " · 1 台"}</button>
          <button className="desk-secondary" disabled={!renting || !single} onClick={() => open("租赁转买断")}>租赁转买断</button>
        </>}
        {single && picked[0].status === "已买断" && <button className="desk-secondary" onClick={() => open("撤销买断")}>撤销买断</button>}
        <button className="desk-secondary" disabled={!picked.length} onClick={() => open("更正租期与租金")}>更正租期与租金</button>
        <button className="desk-secondary" disabled={!single || !renting} onClick={() => open("异常跟进")}>异常跟进</button>
      </div>
      {!picked.length && visibleMachines.some(item => item.status === "租赁中") && <p className="desk-note">请先勾选要续租或归还的设备。买断和异常跟进每次办理一台。</p>}
      {picked.length > 1 && renting && <p className="desk-note">续租每次最多 50 台。部分归还请逐台办理，整单归还请点「全部剩余归还」。</p>}
    </>}
  </ActionDialog>;
}

const statusOptions = { "": "全部履约", renting: "租赁中", returned: "已归还", purchased: "已买断", closed: "已结束" };
const dueOptions: Record<string, string> = { "": "全部到期日", overdue: "已逾期", today: "今日到期", soon: "3 天内到期" };
const settleOptions: Record<string, string> = { "": "全部结算", receipts: "结束待收款", pending: "结束待结算", completed: "订单完结" };

function filterKey(options: Record<string, string>, value: string | null) {
  return Object.keys(options).find(key => key === value || options[key] === value) || "";
}

function matchStatus(items: RentalMachine[], status: string) {
  if (status === "renting") return items.some(machine => machine.status === "租赁中");
  if (status === "returned") return items.every(machine => machine.status === "已归还");
  if (status === "purchased") return items.every(machine => machine.status === "已买断");
  if (status === "closed") return items.every(machine => machine.status !== "租赁中");
  return true;
}

function matchSettlement(order: RentalOrder, filter: string) {
  if (filter === "pending") return !!order.settlement && order.settlement !== "订单完结";
  return !filter || order.settlement === settleOptions[filter];
}

export function RentalDesk() {
  const rentals = useRentalOrders();
  const desk = useDesk("rental");
  const { params, update, matches, href } = desk;
  const legacy = params.get("status");
  const status = filterKey(statusOptions, legacy);
  const settlement = filterKey(settleOptions, params.get("settlement") || (legacy === "待收款" ? "receipts" : ""));
  const machines = params.get("view") === "machines" && !settlement;
  const due = settlement ? "" : filterKey(dueOptions, params.get("due") || (legacy === "即将到期" ? "soon" : ""));
  const clear = () => update({ status: "", due: "", settlement: "", search: "" });
  const rows = rentals.flatMap(order => {
    if (!matchSettlement(order, settlement)) return [];
    if (!machines && !matchStatus(order.machines, status)) return [];
    const matching = order.machines.filter(item => (!machines || matchStatus([item], status))
      && (!due || item.due === dueOptions[due])
      && matches(order.customer, order.phone, order.number, order.platformOrder, order.seller, order.handler, item.model, item.sn, item.code, item.buyout?.number));
    return (machines ? matching : matching.slice(0, 1)).map(machine => ({ order, machine, hits: matching.length }));
  });
  const selected = rentals.find(order => order.number === desk.selected);
  const panel = params.get("panel");
  const selectedSn = selected?.machines.find(machine => machine.sn === params.get("sn"))?.sn;
  const validSelection = selected && (!params.get("sn") || selectedSn);
  const newRental = params.get("action") === "new" || !!params.get("inventoryId");
  return <>
    <Toolbar desk={desk} current={machines ? "machines" : "orders"} tabs={{ orders: "按订单", machines: "按设备" }}
      change={view => update({ view, status, settlement: view === "machines" ? "" : settlement })} placeholder="客户、单号、SN、业务员或经手人" create={() => update({ action: "new" }, true)} clear={clear}>
      <Filter label="租赁状态" options={statusOptions} value={status} change={value => update({ status: value, due, settlement })} />
      <Filter label="到期区间" options={dueOptions} value={due} change={value => update({ due: value, status, settlement: "" })} />
      <Filter label="结算状态" options={settleOptions} value={settlement} change={value => update({ settlement: value, status, due: "", view: "orders" })} />
    </Toolbar>
    <table className="work-table service-table">
      <thead><tr><th>{machines ? "设备 / SN" : "客户 / 租赁单"}</th><th className="svc-extra">{machines ? "客户 / 单号" : "设备 / 数量"}</th>
        <th className="svc-extra">约定到期 / 起租</th><th className="svc-extra">{machines ? "逐机租金" : "整单租金"}</th><th>履约 / 结算</th><th>操作</th></tr></thead>
      <tbody>{rows.map(({ order, machine, hits }) => {
        const client = <>{order.customer}<small>{order.number}</small></>;
        const unit = <>{machine.model}<small>{machines || order.machines.length === 1 ? machine.sn : `匹配 ${hits} / ${order.machines.length} 台`}</small></>;
        const sn = machines ? machine.sn : "";
        const statuses = [...new Set(order.machines.map(item => item.status))];
        const mixed = statuses.length > 1 && !statuses.includes("租赁中");
        const state = machines ? machine.status : mixed ? "已结束 · 归还 / 买断" : statuses.join(" / ");
        const active = order.machines.filter(item => item.status === "租赁中");
        const nearest = machines ? machine : active.sort((a, b) => a.end.localeCompare(b.end))[0] || machine;
        const panel = !machines && order.settlement && order.settlement !== "订单完结" ? "收款与结算" : "租赁设备";
        return <tr key={machine.sn} data-selected={desk.selected === order.number}>
          <td><IntentLink scroll={false} className="desk-item" href={href(order.number, { sn })}>{machines ? unit : client}</IntentLink>
            <small className="svc-compact">{machines ? order.number : order.machines.length > 1 ? `${active.length} / ${order.machines.length} 台在租` : machine.sn}<time>{nearest.end}</time></small></td>
          <td className="svc-extra">{machines ? client : unit}</td><td className="svc-extra svc-date">{nearest.end}<small>{nearest.start}</small></td>
          <td className="svc-extra">{machines ? `¥${machine.rent}` : money(order.rent)}<small>{order.plan} · {order.payment}</small></td>
          <td>{state}<small className={nearest.due === "已逾期" || nearest.due === "今日到期" ? "svc-attention" : undefined}>{nearest.due || order.settlement || order.payment}</small></td>
          <td><IntentLink className="svc-link" scroll={false} href={href(order.number, { sn, panel })}>{panel === "收款与结算" ? "结算" : "办理"}</IntentLink></td>
        </tr>;
      })}</tbody>
    </table>
    <Results count={rows.length} unit={machines ? "台设备" : "张租赁单"} clear={clear} />
    {desk.selected && (validSelection ? <RentalDetail key={`${selected.number}-${params.get("sn")}`} order={selected}
      sn={selectedSn} panel={panel === "收款与结算" || panel === "租赁设备" ? panel : ""} close={desk.close} /> : <MissingRecord entry="rental" />)}
    {!desk.selected && newRental && <RentalDraft deviceId={params.get("inventoryId") || undefined} onClose={desk.close} />}
  </>;
}
