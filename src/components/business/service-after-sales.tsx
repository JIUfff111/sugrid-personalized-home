import { useState } from "react";
import { usePageRoute } from "../original-home/page-route";
import { IntentLink } from "../original-home/IntentLink";
import { entryHref } from "../original-home/home-entries";
import type { Device } from "../original-home/inventory-totals";
import { beijingTime } from "./business-time";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { Field, Filter, findText, MissingRecord, Pick, Results, ServiceReview, Toolbar, useDesk } from "./service-actions";
import { contacts, serviceRecords, serviceTypes, type ServiceOperation, type ServiceRecord } from "./service-samples";
import { money } from "./sale-entry";
import { saleOrders } from "./sale-data";
import { useInventoryPreview } from "./use-inventory-preview";
import { updateCase, useServiceRecords } from "./use-service-preview";

function useSources() {
  const cases = useServiceRecords();
  return saleOrders.filter(sale => sale.status === "有效销售" && !sale.rental)
    .flatMap(sale => sale.items.filter(item => !item.exchange).map(machine => {
      const related = cases.find(item => item.sale === sale.number && item.sn === machine.sn);
      return { sale, machine: { ...machine, service: related?.number || machine.service } };
    }));
}
type SaleSource = ReturnType<typeof useSources>[number];

function SaleSnapshot({ source }: { source: SaleSource }) {
  const { sale, machine } = source;
  return <dl className="svc-summary">
    <div><dt>原销售单</dt><dd>{sale.number}（演示）</dd></div>
    <div><dt>销售日期 / 渠道</dt><dd>{sale.date} · {sale.channel}</dd></div>
    <div><dt>原售价 / 采购成本</dt><dd>{money(machine.price)} / {money(machine.cost)}</dd></div>
    <div><dt>原仓</dt><dd>{machine.warehouse}</dd></div>
  </dl>;
}

function RefundFields({ source }: { source: SaleSource }) {
  return <>
    <Field label="退款金额（原售价）" kind="fixed" value={money(source.machine.price)} />
    <Field label="恢复库存仓库" kind="fixed" value={source.machine.warehouse} />
    <Pick label="收货、验收及原渠道退款" options={["待核对", "均已完成"]} />
    <p className="desk-note desk-wide">客户退货退款。核对原机 SN、验收实物并确认原渠道已退款后，再登记退款结果。</p>
  </>;
}

function NewCase({ sn, refund, close, open }: { sn: string; refund: boolean; close: () => void; open: (number: string) => void }) {
  const sold = useSources();
  const cases = useServiceRecords();
  const [query, setQuery] = useState(sn);
  const [source, setSource] = useState(() => sold.find(item => item.machine.sn === sn && !item.machine.service));
  const [type, setType] = useState(refund ? "退货退款" : "维修");
  const matches = sold.filter(({ machine, sale }) => findText(query, machine.sn, machine.model, machine.code, sale.number, sale.orderNo));
  if (!source) return <ActionDialog title="新增售后 · 查找原销售" wide onClose={close}>
    <div className="svc-search"><ListSearch value={query} change={setQuery} placeholder="搜索原销售单号、型号、设备编号或 SN" /></div>
    <div className="svc-picks">
      {matches.map(row => {
        const { machine, sale } = row;
        const details = <span>{machine.model} · {machine.sn}<small>{sale.number} · {sale.channel} · {money(machine.price)}</small></span>;
        if (machine.service) return <IntentLink key={sale.number + machine.sn} href={entryHref("service", { recordId: machine.service })}>
          {details}<span className="svc-link">查看 {machine.service}</span>
        </IntentLink>;
        return <button type="button" key={machine.sn} onClick={() => setSource(row)}>{details}<span className="svc-link">登记售后</span></button>;
      })}
    </div>
    {!matches.length && <p className="desk-note">未找到原销售记录，请核对单号或 SN。</p>}
  </ActionDialog>;
  return <ServiceReview title="新增售后" wide onClose={close} check={data => {
    if (!String(data.get("售后原因")).trim()) return "请填写售后原因。";
    if (type === "退货退款" && data.get("收货、验收及原渠道退款") !== "均已完成") return "请核对收货、验收和原渠道退款。";
    return "";
  }} onFinish={data => {
    const number = `SH-${String(321 + cases.length).padStart(4, "0")}`;
    const { sale, machine } = source;
    const returned = type === "退货退款";
    updateCase({ number, type, model: machine.model, sn: machine.sn, code: machine.code, sale: sale.number,
      channel: sale.channel, handler: "陈晓", stored: false, issue: String(data.get("售后原因")),
      tracking: String(data.get("寄回快递单号")).trim() || "待补录", location: returned ? machine.warehouse : "寄回途中",
      condition: [data.get("问题描述"), data.get("备注")].filter(Boolean).join(" · ") || (returned ? "检查合格" : "待签收后检查"),
      received: returned ? beijingTime() : undefined,
      stage: returned ? "已退款并恢复库存" : "待签收", actions: returned ? [] : ["确认收件", "取消售后"] });
    open(number);
  }} summary={<>
    <div className="svc-brief"><strong>{source.machine.model} · {source.machine.sn}</strong><span>{source.machine.spec}</span></div>
    <SaleSnapshot source={source} />
  </>}>
    <div className="desk-fields svc-fields">
      <Pick label="售后类型" options={serviceTypes} value={type} change={setType} />
      <Field label="售后原因" />
      {type === "退货退款" && <RefundFields source={source} />}
      <Field label="寄回快递单号" wide /><Field label="问题描述" kind="note" /><Field label="备注" kind="note" />
      <button className="svc-link" type="button" onClick={() => { setSource(undefined); setQuery(""); }}>重新选择已售设备</button>
    </div>
  </ServiceReview>;
}

function ReplacementFields() {
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState<Device>();
  const matching = useInventoryPreview().filter(item => item.destination === "在库" && item.business.includes("sales")
    && findText(search, item.sn, item.model, item.warehouse, item.code));
  return <>
    <div className="svc-search desk-wide"><ListSearch value={search} change={setSearch} placeholder="输入替换机 SN、编号或型号" /></div>
    <div className="svc-picks svc-replacements desk-wide">
      {matching.map(item => <button key={item.sn} type="button" aria-pressed={choice?.sn === item.sn} onClick={() => setChoice(item)}>
        <span>{item.model} · {item.sn}<small>{item.warehouse} · {item.spec}</small></span>
        <span className="svc-link">{choice?.sn === item.sn ? "已选" : "选择"}</span>
      </button>)}
      {!matching.length && <p className="desk-note">未找到在库设备。</p>}
    </div>
    <Field label="本次预留替换机" key={choice?.sn} kind="fixed" value={choice ? `${choice.model} · ${choice.sn}` : ""} wide />
    <Field label="交接备注" kind="note" />
  </>;
}

function CaseAction({ item, action, source, close, finish }: {
  item: ServiceRecord; action: ServiceOperation; source?: SaleSource; close: () => void; finish: (data: FormData) => void;
}) {
  const [outcome, setOutcome] = useState("继续暂存");
  function check(data: FormData) {
    const text = (name: string) => String(data.get(name) || "").trim();
    if (action === "登记替换机发货") {
      const reserved = item.replacement?.split(" · ")[0];
      if (text("实际寄出替换机 SN").toUpperCase() !== reserved) return `实际寄出的设备与预留机 ${reserved} 不一致，请核对 SN。`;
      if (!text("寄出运单号")) return "请填写寄给客户的运单号。";
      if (text("寄出运单号").toUpperCase() === item.tracking) return "寄出运单号与客户寄回单号重复，请核对寄出的运单。";
    }
    if ((action === "预留替换机" || action === "更换替换机") && !text("本次预留替换机")) return "请先选择要寄给客户的设备。";
    if (action === "检查原机" && outcome !== "继续暂存" && !text("检查结果")) return "请先填写原机检查合格的结果。";
    if (action === "取消售后" && item.stored && text("原机交还情况") !== "已归还客户") return "请先确认原机已归还客户。";
    if (action === "确认收件" && text("核对原机 SN").toUpperCase() !== item.sn) return `请核对原机 SN ${item.sn}。`;
    if (action === "确认退款并恢复库存" && text("收货、验收及原渠道退款") !== "均已完成") return "请核对收货、验收和原渠道退款。";
    return "";
  }
  return <ServiceReview title={action} onClose={close} wide={action.includes("替换机")} check={check} onFinish={finish}
    result={() => {
      if (action === "登记替换机发货") return <p className="svc-result">替换机发货后，原机仍在售后暂存，等待检查。</p>;
      if (action === "解除预留") return <p className="svc-result">仅解除替换机预留，原机 {item.sn} 继续暂存于{item.location}。</p>;
      if (action === "取消售后" && item.stored) return <p className="svc-result">原机 {item.sn} 已交还客户，取消后移出售后暂存。{item.replacement && "同时解除替换机预留。"}</p>;
    }}
    summary={<div className="svc-brief">
    <strong>{item.number} · {item.model} · 原机 {item.sn}</strong><span>{item.stage} · {item.location}</span>
    {item.replacement && <span>替换机 {item.replacement}</span>}
  </div>}>
    <div className="desk-fields svc-fields">
      {action === "确认收件" && <><Field label="寄回快递单号" kind="fixed" value={item.tracking} /><Field label="核对原机 SN" /></>}
      {(action === "确认收件" || action === "补充机器状况") && <>
        <Field label="机器状况" value={item.stored ? item.condition : ""} wide /><Field label="签收备注" kind="note" />
      </>}
      {action === "开始维修" && <Field label="交接备注" kind="note" />}
      {action === "记录维修进展" && <Field label="维修进展" kind="note" value={item.condition} />}
      {action === "确认已归还客户" && <>
        <Field label="维修结果" kind="note" /><Field label="归还说明" wide />
        <p className="desk-note desk-wide">请确认修复后的原机已交还客户，归还后移出售后暂存。</p>
      </>}
      {action === "取消售后" && <>
        {item.stored && <Pick label="原机交还情况" options={["待核对", "已归还客户"]} />}
        {item.replacement && <p className="desk-note desk-wide">取消换货将同时解除替换机预留。</p>}
        <Field label="取消原因" kind="note" />
      </>}
      {(action === "预留替换机" || action === "更换替换机") && <ReplacementFields />}
      {action === "解除预留" && <><p className="desk-wide desk-note">释放当前替换机，原机继续暂存，工单回到待预留状态。</p><Field label="交接备注" kind="note" /></>}
      {action === "登记替换机发货" && <>
        <Field label="实际寄出替换机 SN" placeholder="扫描或输入实际寄出设备 SN" /><Field label="寄出运单号" />
        <p className="desk-note desk-wide">客户寄回单号 {item.tracking}。此次登记替换机出库，原机仍需在售后暂存中检查。</p>
      </>}
      {action === "检查原机" && <>
        <Field label="检查结果" kind="note" /><Pick label="原机去向" options={["继续暂存", "检查合格，转入正式库存"]} change={setOutcome} />
        {outcome === "继续暂存" ? <Field label="待处理事项" /> : <Field label="入库仓库" kind="fixed" value={item.location} />}
      </>}
      {action === "确认退款并恢复库存" && source && <><RefundFields source={source} /><Field label="处理说明" kind="note" /></>}
    </div>
  </ServiceReview>;
}

function CaseDetail({ item, stock, close, direct }: { item: ServiceRecord; stock: boolean; close: () => void; direct: boolean }) {
  const sold = useSources();
  const [action, setAction] = useState<ServiceOperation | undefined>(direct ? item.actions[0] : undefined);
  const source = sold.find(row => row.machine.sn === item.sn && row.sale.number === item.sale);
  function finish(data: FormData) {
    const changes: Partial<ServiceRecord> = {};
    const text = (name: string) => String(data.get(name) || "").trim();
    if (action === "登记替换机发货") {
      changes.stage = "原机待检查";
      changes.replacement = `${text("实际寄出替换机 SN").toUpperCase()} · 已发货 · ${text("寄出运单号")}`;
      changes.actions = ["检查原机", "补充机器状况"];
    } else if (action === "检查原机") {
      changes.condition = text("检查结果") || item.condition;
      if (text("原机去向") !== "继续暂存") {
        changes.stage = "已转正式库存";
        changes.stored = false;
        changes.actions = [];
      }
    } else if (action === "解除预留" || action === "确认收件") {
      changes.stage = "待预留替换机";
      changes.replacement = undefined;
      changes.actions = ["预留替换机", "补充机器状况", "取消售后"];
      if (action === "确认收件") {
        changes.received = beijingTime();
        changes.stored = true;
        changes.location = source?.machine.warehouse || item.location;
        changes.condition = text("机器状况") || "待补录";
        if (item.type === "维修") {
          changes.stage = "待维修";
          changes.actions = ["开始维修", "补充机器状况", "取消售后"];
        }
      }
    } else if (action === "预留替换机" || action === "更换替换机") {
      changes.stage = "替换机待发货";
      changes.replacement = `${text("本次预留替换机").split(" · ").at(-1)} · 已预留`;
      changes.actions = ["登记替换机发货", "更换替换机", "解除预留", "取消售后"];
    } else if (action === "开始维修") {
      changes.stage = "维修中";
      changes.actions = ["记录维修进展", "确认已归还客户", "补充机器状况", "取消售后"];
    } else if (action === "记录维修进展" || action === "补充机器状况") {
      changes.condition = text("维修进展") || text("机器状况") || item.condition;
    } else {
      changes.stored = false;
      changes.actions = [];
      changes.replacement = undefined;
      changes.location = action === "确认退款并恢复库存" ? item.location : "客户处";
      changes.stage = action === "取消售后" ? "已取消" : action === "确认退款并恢复库存" ? "已退款并恢复库存" : "已归还客户";
    }
    if (!changes.actions?.length && changes.stage) changes.overdue = false;
    updateCase({ ...item, ...changes });
    setAction(undefined);
  }
  if (action) return <CaseAction item={item} action={action} source={source} close={() => setAction(undefined)} finish={finish} />;
  return <ActionDialog title={`${item.number} · ${item.type}`} wide onClose={close}>
    {!serviceRecords.includes(item) && <p className="svc-result" role="status">已更新演示工单，刷新页面后恢复示例数据。</p>}
    <div className="svc-brief"><strong>{item.stage}{item.overdue && " · 签收超 24 小时"}</strong><span>{item.issue} · {contacts[item.number] || item.channel}</span></div>
    <div className="svc-route"><span>客户原机</span><strong>{item.model} · {item.sn}</strong>
      <span>{item.location}{item.stored && " · 售后暂存"}</span></div>
    {item.type === "换货" && <div className="svc-route"><span>替换机</span><strong>{item.replacement || "当前无预留"}</strong>
      <span>{item.stage === "原机待检查" ? "换货已解决 · 原机待检查" : item.actions.length ? "尚未发货" : "已结束"}</span></div>}
    <div className="desk-actions svc-buttons">
      {item.actions.map((name, index) => <button type="button" key={name} className={index ? "desk-secondary" : "button button-primary work-action"} onClick={() => setAction(name)}>{name}</button>)}
    </div>
    <dl className="svc-summary">
      <div><dt>客户寄回运单</dt><dd>{item.tracking}</dd></div><div><dt>签收时间</dt><dd>{item.received || "待签收"}</dd></div>
      <div><dt>经手人</dt><dd>{item.handler}</dd></div><div><dt>机器状况</dt><dd>{item.condition}</dd></div>
    </dl>
    {source && <><h3 className="svc-subhead">原销售 · {source.machine.spec}</h3><SaleSnapshot source={source} /></>}
    <div className="desk-actions">
      {item.stored && <IntentLink className="svc-link" href={entryHref(stock ? "service" : "serviceStock", { recordId: item.number })}>{stock ? "查看原售后单" : "查看暂存设备"}</IntentLink>}
      {item.code && <IntentLink className="svc-link" href={entryHref("history", { inventoryId: item.code })}>设备履历（演示）</IntentLink>}
      {item.code && item.stage.includes("库存") && <IntentLink className="svc-link" href={entryHref("print")}>标签设计</IntentLink>}
    </div>
  </ActionDialog>;
}

const types = { "": "全部类型", repair: "维修", exchange: "换货", customer_return: "退货退款" };
const progress = { "": "全部进度", awaiting_receipt: "待签收", awaiting_repair: "待维修", repairing: "维修中", awaiting_replacement: "待预留替换机",
  awaiting_shipment: "替换机待发货", awaiting_original_disposition: "原机待检查", awaiting_refund_completion: "待确认退款与入库",
  resolved: "已归还客户", restocked: "已转正式库存", refunded: "已退款并恢复库存", cancelled: "已取消" };
const locations = { "": "全部去向", stored: "仅看售后暂存" };
const actionLabels: Partial<Record<ServiceOperation, string>> = {
  "确认退款并恢复库存": "退款入库", "登记替换机发货": "换货发出", "记录维修进展": "记录进展", "预留替换机": "预留设备",
};

export function AfterSalesDesk({ stock }: { stock: boolean }) {
  const desk = useDesk(stock ? "serviceStock" : "service");
  const { params, search, href, matches, update } = desk;
  const refund = usePageRoute().page.href.split("?")[0] === "/sales/customer-return";
  const scope = params.get("scope") || (stock || search ? "all" : "todo");
  const type = params.get("resolutionType") || params.get("type") || "";
  const selectedType = Object.entries(types).find(([key, label]) => key === type || label === type)?.[0] || "";
  const step = params.get("progress") || "";
  const stored = stock || params.get("location") === "stored";
  const clear = () => update({ scope: "", type: "", resolutionType: "", progress: "", location: "", search: "" });
  const sn = params.get("sn") || "";
  const cases = useServiceRecords();
  const items = cases.filter(item => !stock || item.stored);
  const selected = cases.find(item => desk.selected ? item.number === desk.selected : item.sn === sn && item.actions.length);
  const rows = items.filter(item => {
    const matchingScope = stock || scope === "all" || scope === (item.actions.length ? "todo" : "history");
    const matchingType = !selectedType || types[selectedType as keyof typeof types] === item.type;
    const matchingProgress = !step || progress[step as keyof typeof progress] === item.stage;
    return matchingScope && matchingType && matchingProgress && (!stored || item.stored)
      && matches(item.number, item.sn, item.code, item.model, item.tracking, item.replacement, item.sale, item.channel, item.issue, contacts[item.number], item.sale.replace("XS-", "SO-"));
  });
  return <>
    <Toolbar desk={desk} current={stock ? "stored" : scope} tabs={stock ? { stored: `暂存 ${rows.length} 台` } : { todo: "待处理", history: "已结束", all: "全部" }}
      change={scope => update({ scope, progress: "" })} clear={clear} create={stock ? undefined : () => update({ action: "new" }, true)} placeholder="搜索工单、客户、运单或 SN">
      <Filter label="售后类型" options={types} value={selectedType} change={value => update({ type: "", resolutionType: value, progress: "" })} />
      <Filter label="处理进度" options={progress} value={step} change={value => update({ progress: value })} />
      {!stock && <Filter label="机器去向" options={locations} value={stored ? "stored" : ""} change={value => update({ location: value })} />}
    </Toolbar>
    <table className="work-table service-table">
      <thead><tr><th>原机 / SN</th><th className="svc-extra">售后单 / 寄回运单</th><th className="svc-extra">{stock ? "暂存仓库" : "客户 / 售后原因"}</th>
        <th className="svc-extra">签收时间</th><th>类型 / 进度</th><th>操作</th></tr></thead>
      <tbody>{rows.map(item => <tr key={item.number} data-selected={selected === item}>
        <td><IntentLink className="desk-item" scroll={false} href={href(item.number)}>{item.model}<small>{item.sn}</small></IntentLink><small className="svc-compact">{item.number}</small></td>
        <td className="svc-extra">{item.number}<small>{item.tracking}</small></td>
        <td className="svc-extra">{stock ? item.location : contacts[item.number]?.split(" · ")[0] || item.channel}<small>{stock ? item.handler : item.issue}</small></td>
        <td className="svc-extra svc-date">{item.received?.split(" ")[0] || "待签收"}<small className={item.overdue ? "svc-attention" : undefined}>{item.overdue ? "签收超 24 小时" : item.received?.split(" ")[1]}</small></td>
        <td>{item.type}<small>{item.stage}</small>{item.overdue && <small className="svc-compact svc-attention">签收超 24 小时</small>}</td>
        <td><IntentLink className="svc-link" scroll={false} href={href(item.number, { panel: "next" })}>{actionLabels[item.actions[0]] || item.actions[0] || "查看结果"}</IntentLink></td>
      </tr>)}</tbody>
    </table>
    <Results count={rows.length} unit={stock ? "台设备" : "张售后单"} clear={clear} />
    {selected ? <CaseDetail key={selected.number} item={selected} stock={stock} close={desk.close} direct={params.get("panel") === "next"} />
      : desk.selected ? <MissingRecord entry={desk.entry} />
      : !stock && (params.get("action") === "new" || sn) && <NewCase sn={sn} refund={refund} close={desk.close}
        open={recordId => update({ action: "", sn: "", recordId, scope: "all" })} />}
  </>;
}
