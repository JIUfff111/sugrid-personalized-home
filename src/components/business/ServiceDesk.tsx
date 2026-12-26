import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronRight, Plus, X } from "lucide-react";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { ListSearch } from "./ListTools";
import { Choice } from "./WorkControls";
import { ServiceActionDialog, type ServiceAction, type ServiceOperation } from "./service-actions";
import { rentals, serviceRecords, serviceTypes, type RentalOrder, type ServiceRecord } from "./service-samples";

type DeskEntry = "rental" | "service" | "serviceStock";
type OpenAction = (action: ServiceAction) => void;

function RentalDetail({ order, open }: { order: RentalOrder; open: OpenAction }) {
  const [settlement, setSettlement] = useState(order.payment === "待收款");
  const actions: readonly ServiceOperation[] = settlement ? ["编辑收款约定", "登记租金调整"] : order.actions;
  const subject = `${order.number} · ${order.customer} · ${order.rent}`;
  return <>
    <h2>{order.customer} <small>{order.number} · {order.status}</small></h2>
    <div className="work-tabs" role="group" aria-label="订单详情">
      <button type="button" aria-pressed={!settlement} onClick={() => setSettlement(false)}>租赁设备</button>
      <button type="button" aria-pressed={settlement} onClick={() => setSettlement(true)}>收款与结算</button>
    </div>
    {settlement ? <dl>
      <div><dt>约定租金</dt><dd>{order.rent}</dd></div>
      <div><dt>收款状态</dt><dd>{order.payment}</dd></div>
      <div><dt>收款约定</dt><dd>{order.collection}</dd></div>
      <div><dt>押金</dt><dd>{order.deposit}</dd></div>
      <div><dt>结算流水</dt><dd>{order.transaction}</dd></div>
    </dl> : <>
      <dl>
        <div><dt>约定租期</dt><dd>{order.start} 至 {order.end}</dd></div>
        <div><dt>经手人</dt><dd>{order.handler}</dd></div>
        <div><dt>约定租金</dt><dd>{order.rent}</dd></div>
        <div><dt>押金</dt><dd>{order.deposit}</dd></div>
      </dl>
      {order.machines.map(item => <div key={item.sn} className="service-machine">
        <span>{item.model} · SN {item.sn}</span>
        {item.code && <IntentLink href={entryHref("history", { inventoryId: item.code })}>查看库存流转<ChevronRight size={14} /></IntentLink>}
      </div>)}
    </>}
    <div className="desk-actions">
      {settlement && order.payment === "待收款" && <button className="button button-primary work-action"
        type="button" onClick={() => open({ name: "登记收款", subject })}>登记收款</button>}
      {actions.map(name => <button key={name} type="button" className="desk-secondary"
        onClick={() => open({ name, subject, machines: ["登记续租", "确认归还", "租赁转买断"].includes(name) ? order.machines : undefined })}>
        {name}
      </button>)}
    </div>
  </>;
}

function CaseDetail({ item, stock, open }: { item: ServiceRecord; stock: boolean; open: OpenAction }) {
  return <>
    <h2>{item.model} <small>{item.number} · {item.type} · {item.stage}</small></h2>
    <p>SN {item.sn} · {item.issue}{item.overdue && " · 签收超 24 小时"}</p>
    <dl>
      <div><dt>原销售单</dt><dd>{item.code ? <IntentLink href={entryHref("records", { search: item.sale })}>{item.sale}<ChevronRight size={14} /></IntentLink> : item.sale} · {item.channel}</dd></div>
      <div><dt>寄回快递单号</dt><dd>{item.tracking}</dd></div>
      <div><dt>签收时间</dt><dd>{item.received || "待签收"}</dd></div>
      <div><dt>经手人</dt><dd>{item.handler}</dd></div>
      <div><dt>原机去向</dt><dd>{item.location}{item.stored && " · 售后暂存"}</dd></div>
      <div><dt>机器状况</dt><dd>{item.condition}</dd></div>
      {item.replacement && <div><dt>替换机{item.stage === "原机待检查" && " · 换货已解决"}</dt><dd>{item.replacement}</dd></div>}
    </dl>
    <div className="desk-actions">
      {item.actions.map((name, index) => <button key={name} type="button" className={index === 0 ? "button button-primary work-action" : "desk-secondary"}
        onClick={() => open({ name, subject: [item.number, item.model, `原机 SN ${item.sn}`, item.replacement && `替换机 ${item.replacement}`].filter(Boolean).join(" · ") })}>{name}</button>)}
      {item.stored && <IntentLink href={entryHref(stock ? "service" : "serviceStock", { recordId: item.number })}>
        {stock ? "查看原售后单" : "查看暂存设备"}<ChevronRight size={14} />
      </IntentLink>}
      {item.code && <IntentLink href={entryHref("devices", { inventoryId: item.code })}>设备档案<ChevronRight size={14} /></IntentLink>}
    </div>
  </>;
}

const rentalOptions = ["全部状态", "租赁中", "即将到期", "已归还", "待收款"];
const caseOptions = ["全部类型", ...serviceTypes];

export function ServiceDesk({ entry }: { entry: DeskEntry }) {
  const params = useSearchParams();
  const [action, setAction] = useState<ServiceAction>();
  const rental = entry === "rental";
  const stock = entry === "serviceStock";
  const query = params.get("search") || "";
  const term = query.trim().toLowerCase();
  const matches = (values: string[]) => values.some(text => text.toLowerCase().includes(term));
  const detailKey = rental ? "orderKey" : "recordId";
  const number = params.get(detailKey)?.replace(/^order:/, "");
  const cases = stock ? serviceRecords.filter(item => item.stored) : serviceRecords;
  const order = rentals.find(item => item.number === number);
  const record = cases.find(item => item.number === number);
  const tabs = rental ? ["按订单", "按设备"] : ["待处理", "已结束", "全部"];
  const tabKeys = rental ? ["orders", "machines"] : ["todo", "history", "all"];
  const view = rental ? "view" : "scope";
  const defaultTab = stock || (!rental && query) ? "all" : tabKeys[0];
  const active = stock ? "all" : tabKeys.find(key => key === params.get(view)) || defaultTab;
  const machines = rental && active === "machines";
  const filters = rental ? rentalOptions : caseOptions;
  const filterKey = rental ? "status" : "type";
  const filter = filters.find(item => item === params.get(filterKey)) || filters[0];

  function filterList(values: Record<string, string>) {
    const url = new URL(window.location.href);
    url.searchParams.delete(detailKey);
    for (const [key, value] of Object.entries(values)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }

  function linkTo(id?: string) {
    const options = new URLSearchParams(params);
    options.delete(detailKey);
    if (id && id !== number) options.set(detailKey, rental ? `order:${id}` : id);
    return entryHref(entry, Object.fromEntries(options));
  }

  const rentalRows = rental ? rentals.flatMap(item => {
    const matchingStatus = filter === rentalOptions[0] || filter === item.status || filter === item.payment || (filter === "即将到期" && item.due);
    if (!matchingStatus) return [];
    const devices = item.machines.filter(device => matches([item.number, item.customer, device.sn, device.model, device.code || ""]));
    return (machines ? devices : devices.slice(0, 1)).map(machine => ({ item, machine }));
  }) : [];
  const caseRows = rental ? [] : cases.filter(item => {
    const matchingTab = active === "all" || active === (item.actions.length ? "todo" : "history");
    const matchingType = filter === caseOptions[0] || filter === item.type;
    return matchingTab && matchingType && matches([item.number, item.model, item.sn, item.sale, item.tracking, item.code || ""]);
  });
  const count = rental ? rentalRows.length : caseRows.length;
  const newTitle = rental ? "新增租赁" : "新增售后";
  const columns = rental
    ? [machines ? "设备 / SN" : "客户 / 租赁单", machines ? "客户 / 租赁单" : "租赁设备", "到期日 / 起租日", "整单租金", "租赁状态"]
    : [stock ? "暂存原机 / SN" : "售后单 / 类型", stock ? "关联售后单" : "原机 / SN", "签收时间", stock ? "暂存仓库" : "售后原因", "处理进度"];
  return <>
    <div className="work-toolbar service-toolbar">
      {stock ? <span className="register-count">暂存 {count} 台</span> : <div className="work-tabs" role="group" aria-label={rental ? "显示方式" : "工单范围"}>
        {tabs.map((label, index) => <button key={label} type="button" aria-pressed={active === tabKeys[index]}
          onClick={() => filterList({ [view]: tabKeys[index] })}>{label}</button>)}
      </div>}
      <Choice label={rental ? "租赁状态" : "售后类型"} value={filter} options={filters} onChange={value => filterList({ [filterKey]: value })} />
      <ListSearch value={query} change={search => filterList({ search })} placeholder={rental ? "搜索客户、租赁单或 SN" : "搜索售后单、销售单或 SN"} />
      {!stock && <button className="button button-primary work-action" type="button" onClick={() => setAction({ name: newTitle, sn: params.get("sn") || "" })}>
        <Plus size={16} />{newTitle}
      </button>}
    </div>
    {number && <section className="device-profile service-profile" aria-label={rental ? "租赁单详情" : "售后单详情"} key={number}>
      <IntentLink className="icon-button" href={linkTo()} replace scroll={false} aria-label="关闭详情"><X size={17} /></IntentLink>
      {rental && order ? <RentalDetail order={order} open={setAction} /> : !rental && record
        ? <CaseDetail item={record} stock={stock} open={setAction} /> : <p role="status">当前清单中没有此单，请核对单号。</p>}
    </section>}
    <table className="work-table service-table">
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rental ? rentalRows.map(({ item, machine }) => {
        const client = <>{item.customer}<small>{item.number}</small></>;
        const device = <>{machine.model}<small>{machines || item.machines.length === 1 ? machine.sn : `共 ${item.machines.length} 台`}</small></>;
        return <tr key={machine.sn} data-selected={item.number === number}>
          <td><IntentLink className="desk-item" href={linkTo(item.number)} aria-expanded={item.number === number}>{machines ? device : client}</IntentLink>
            <small className="narrow-value">{machines ? item.number : machine.model} · {item.end}</small></td>
          <td>{machines ? client : device}</td>
          <td>{item.end}<small>{item.start} 起租</small></td>
          <td>{item.rent}<small>{item.payment}</small></td>
          <td>{item.status}<small>{item.due || <span className="service-compact-payment">{item.payment}</span>}</small></td>
        </tr>;
      }) : caseRows.map(item => {
        const ticket = <>{item.number}<small>{item.type}</small></>;
        const device = <>{item.model}<small>{item.sn}</small></>;
        return <tr key={item.number} data-selected={item.number === number}>
          <td><IntentLink className="desk-item" href={linkTo(item.number)} aria-expanded={item.number === number}>{stock ? device : ticket}</IntentLink>
            <small className="narrow-value">{stock ? item.number : `${item.model} · ${item.sn}`}</small></td>
          <td>{stock ? ticket : device}</td>
          <td>{item.received?.split(" ")[0] || "待签收"}<small>{item.received?.split(" ")[1]}</small></td>
          <td>{stock ? item.location : item.issue}</td>
          <td>{item.stage}{item.overdue && <small>签收超 24 小时</small>}</td>
        </tr>;
      })}</tbody>
    </table>
    {!count && <div className="work-empty" role="status">没有符合条件的记录
      <button type="button" onClick={() => filterList({ search: "", [filterKey]: "", scope: "" })}>清空筛选</button>
    </div>}
    {!stock && <p className="work-count" aria-live="polite">共 {count} {machines ? "台设备" : rental ? "张租赁单" : "张售后单"}</p>}
    {action && <ServiceActionDialog action={action} onClose={() => setAction(undefined)} />}
  </>;
}
