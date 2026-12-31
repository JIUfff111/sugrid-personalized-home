import { useState } from "react";
import type { ServiceList, Ticket, TicketDetail } from "@/modules/after-sales/read";
import { actionName, progressLabels, serviceTypes, type ServiceAction } from "@/modules/after-sales/workflow";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { usePageRoute } from "../original-home/page-route";
import { useSession } from "../original-home/SessionProvider";
import { inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { InventoryLabels } from "./InventoryLabels";
import { RequestState } from "./InventoryRequest";
import { ListPages } from "./ListTools";
import { money } from "./sale-entry";
import { Filter, Toolbar, useDesk } from "./service-actions";
import { CaseAction, NewCase, SaleSnapshot, type ServiceReceipt } from "./ServiceForms";
import { ActionDialog } from "./WorkControls";
import { CopyValue } from "./CopyValue";

function stage(row: Ticket) {
  if (row.progress !== "resolved") return progressLabels[row.progress];
  if (row.resolutionType === "customer_return") return "已退款并入库";
  if (row.stockStatus === "restocked") return "原机已入库";
  return row.resolutionType === "repair" ? "已交还客户" : "已办结";
}

function TicketInfo({ item, stock, open }: { item: TicketDetail; stock: boolean; open: (action: ServiceAction) => void }) {
  const { state } = useWorkPages();
  const { canOpen } = useSession();
  const [printing, print] = useState(false);
  const stored = item.stockStatus === "stored";
  const inStock = item.originalStatus === "in_stock" && (item.stockStatus === "restocked" || !!item.receiptNo);
  const exchange = item.resolutionType === "exchange";
  const counterpart = stock ? "service" : "serviceStock";
  const repairPending = item.status === "processing" && item.resolutionType === "repair";
  const eventList = <>{item.events.map(event => <div key={event.id} className="trade-line">
    <span>{event.action} · <CopyValue label="SN" value={event.sn} /><small>{event.note}</small></span>
    <span>{event.actor}<small>{event.time}</small></span>
  </div>)}</>;
  return <>
    <div className="svc-brief"><strong>{stage(item)}{item.overdue && " · 签收已满 24 小时"}</strong>
      <span>{[item.customerName, item.customerPhone, item.issueType].filter(Boolean).join(" · ")}</span></div>
    <div className="svc-route"><span>客户原机</span><strong>{item.product} · <CopyValue label="原机 SN" value={item.sn} /></strong>
      <span>{item.warehouseName}{stored && " · 售后暂存"}</span></div>
    {exchange && <div className="svc-route"><span>替换机</span><strong><CopyValue label="替换机 SN" value={item.replacementSn || item.reservedReplacementSn} fallback="暂无预留" /></strong>
      <span>{item.shippedReplacementTrackingNo ? <>已寄出 · <CopyValue label="寄出运单" value={item.shippedReplacementTrackingNo} /></> : item.reservedReplacementId && "已预留"}</span></div>}
    {item.issueDescription && <p className="desk-note">问题描述　{item.issueDescription}</p>}
    {item.actions.length > 0 && <div className="desk-actions svc-buttons">
      {item.actions.map((action, index) => <button type="button" key={action} className={index ? "desk-secondary" : "button button-primary work-action"}
        onClick={() => open(action)}>{actionName(item, action)}</button>)}
    </div>}
    {!item.actions.length && !["resolved", "cancelled"].includes(item.progress) && <p className="stock-warning" role="alert">原机信息或暂存状态有变化，请核对设备履历。</p>}
    {item.receiptNo && <p className="svc-result">退货入库凭证　<CopyValue label="退货入库凭证" value={item.receiptNo} /> · 退款 {money(item.refundAmount)}</p>}
    <dl className="svc-summary">
      <div><dt>寄回运单</dt><dd><CopyValue label="寄回运单" value={item.returnTrackingNo} fallback="—" /></dd></div>
      <div><dt>登记时间 / 经手人</dt><dd>{item.createdAt}<br />{item.createdByName}</dd></div>
      <div><dt>签收时间 / 签收人</dt><dd>{item.receivedAt || "—"}<br />{item.receivedByName}</dd></div>
      <div><dt>机器状况</dt><dd>{[item.receivedCondition, item.receivedNote].filter(Boolean).join(" · ") || "—"}</dd></div>
      {item.processingAt && <div><dt>{repairPending ? "维修进展" : "处理进展"}</dt><dd>{item.processingNote || "—"}<br />{item.processingByName}</dd></div>}
      {item.resolutionNote && <div><dt>{item.resolvedAt ? "处理结果" : "备注"}</dt><dd>{item.resolutionNote}</dd></div>}
      {item.resolvedAt && <div><dt>结束时间</dt><dd>{item.resolvedAt}</dd></div>}
    </dl>
    {item.source && <><h3 className="svc-subhead">原销售 · {item.source.config}</h3><SaleSnapshot source={item.source} link /></>}
    <div className="desk-actions svc-buttons">
      {stored && <IntentLink className="svc-link" href={entryHref(counterpart, { recordId: item.id })}>{stock ? "查看原售后单" : "查看暂存设备"}</IntentLink>}
      {canOpen("devices") && <>
        <IntentLink className="svc-link" href={detailAddress(state.pages, "inventory", item.inventoryId)}>原机履历</IntentLink>
        {(item.reservedReplacementId || item.replacementInventoryId) && <IntentLink className="svc-link"
          href={detailAddress(state.pages, "inventory", item.reservedReplacementId || item.replacementInventoryId!)}>替换机履历</IntentLink>}
        {inStock && <button type="button" className="desk-secondary" onClick={() => print(true)}>打印标签</button>}
      </>}
    </div>
    {item.events.length > 0 && <><h3 className="svc-subhead">工单记录</h3>{eventList}</>}
    {printing && <InventoryLabels ids={[item.inventoryId]} onClose={() => print(false)} />}
  </>;
}

function CaseDetail({ id, stock, direct, close, saved, message }: {
  id: string; stock: boolean; direct: string; close: () => void; saved: (result: ServiceReceipt) => void; message: string;
}) {
  // Freeze the ticket version at the moment the action opens, even if another
  // work page changes inventory and invalidates the detail query.
  const [editing, edit] = useState<{ item: TicketDetail; action: ServiceAction } | null>();
  const { data, error, retry } = useWorkspaceData<TicketDetail>(editing ? null : `/api/after-sales?id=${encodeURIComponent(id)}`);
  usePageChanges(!!editing);
  if (editing) return <CaseAction {...editing} close={() => edit(null)} saved={result => { edit(null); saved(result); }} />;
  if (editing === undefined && data && direct && data.actions[0] === direct) edit({ item: data, action: data.actions[0] });
  return <ActionDialog wide title={data ? `${data.afterSaleNo} · ${serviceTypes[data.resolutionType]}` : "售后单详情"} copyNumber={data?.afterSaleNo} onClose={close}>
    {message && <p className="svc-result" role="status">{message}</p>}
    {data ? <TicketInfo item={data} stock={stock} open={action => edit({ item: data, action })} /> : <RequestState error={error} retry={retry} />}
  </ActionDialog>;
}

function CaseChanges({ creating }: { creating: boolean }) {
  usePageChanges(creating);
  return null;
}

const types = { "": "全部类型", ...serviceTypes };
const progress = { "": "全部进度", ...progressLabels };
const locations = { "": "全部去向", stored: "仅看售后暂存" };

export function AfterSalesDesk({ stock }: { stock: boolean }) {
  const desk = useDesk(stock ? "serviceStock" : "service");
  const { params, search, href, update, selected } = desk;
  const { page } = usePageRoute();
  const { receive } = useWorkPages();
  const refund = page.href.split("?")[0] === "/sales/customer-return";
  const scope = stock ? "all" : params.get("scope") || (search ? "all" : "todo");
  const type = params.get("resolutionType") || params.get("type") || "";
  const step = params.get("progress") || "";
  const location = stock || params.get("location") === "stored" ? "stored" : "";
  const number = params.get("page") || "";
  const id = params.get("inventoryId") || "";
  const sn = params.get("sn") || "";
  const creating = !stock && !selected && !!(refund || params.get("action") === "new" || id || sn);
  const [receipt, setReceipt] = useState<ServiceReceipt>();
  const query = new URLSearchParams({ scope, resolutionType: type, progress: step, location, search, page: number });
  const { data, error, retry } = useWorkspaceData<ServiceList>(`/api/after-sales?${query}`);
  const filter = (changes: Record<string, string>) => update({ page: "", ...changes });
  const clear = () => filter({ scope: "", type: "", resolutionType: "", progress: "", location: "", search: "" });
  function close() {
    setReceipt(undefined);
    if (refund) window.history.replaceState(null, "", entryHref("service"));
    else desk.close();
  }
  function saved(result: ServiceReceipt) {
    setReceipt(result);
    receive(page, entryHref(desk.entry, { scope: creating ? "all" : scope, resolutionType: type, progress: step,
      location, search, page: number, recordId: result.id }));
    inventoryChanged();
  }
  return <>
    <Toolbar desk={desk} current={stock ? "stored" : scope} tabs={stock ? { stored: "售后暂存" } : { todo: "待处理", history: "已结束", all: "全部" }}
      change={scope => filter({ scope, progress: "" })} clear={clear} create={stock ? undefined : () => update({ action: "new" }, true)} placeholder="搜索工单、客户、运单或 SN">
      <Filter label="售后类型" options={types} value={type} change={value => filter({ type: "", resolutionType: value, progress: "" })} />
      <Filter label="处理进度" options={progress} value={step} change={value => filter({ progress: value })} />
      {!stock && <Filter label="机器去向" options={locations} value={location} change={value => filter({ location: value })} />}
    </Toolbar>
    {!data ? <RequestState error={error} retry={retry} /> : !data.total ? <div className="work-empty" role="status">
      {search || step || type || (!stock && location) ? <>没有匹配的工单<button type="button" onClick={clear}>清空筛选</button></>
        : stock ? "暂无售后暂存设备" : scope === "todo" ? "暂无待处理工单" : "暂无售后记录"}
    </div> : <>
      <table className="work-table service-table">
        <thead><tr><th>原机 / SN</th><th className="svc-extra">售后单 / 寄回运单</th><th className="svc-extra">{stock ? "暂存仓库" : "客户 / 售后原因"}</th>
          <th className="svc-extra">签收时间</th><th>类型 / 进度</th><th>操作</th></tr></thead>
        <tbody>{data.items.map(item => <tr key={item.id} data-selected={selected === item.id}>
          <td><IntentLink className="desk-item" scroll={false} href={href(item.id)}>{item.product}</IntentLink>
            <small><CopyValue label="SN" value={item.sn} /></small><small className="svc-compact"><CopyValue label="售后单号" value={item.afterSaleNo} /></small></td>
          <td className="svc-extra"><CopyValue label="售后单号" value={item.afterSaleNo} /><small><CopyValue label="寄回运单" value={item.returnTrackingNo} fallback="—" /></small></td>
          <td className="svc-extra">{stock ? item.warehouseName : item.customerName || item.saleChannel || "—"}<small>{stock ? item.receivedCondition || "待核验" : item.issueType}</small></td>
          <td className="svc-extra svc-date">{item.receivedAt.split(" ")[0] || (item.status === "created" ? "待签收" : "—")}<small className={item.overdue ? "svc-attention" : undefined}>{item.overdue ? "签收已满 24 小时" : item.receivedAt.split(" ")[1]}</small></td>
          <td>{serviceTypes[item.resolutionType]}<small>{stage(item)}</small>{item.overdue && <small className="svc-compact svc-attention">签收已满 24 小时</small>}</td>
          <td><IntentLink className="svc-link" scroll={false} href={href(item.id, { panel: item.actions[0] || "" })}>{item.actions[0] ? actionName(item, item.actions[0]) : "查看详情"}</IntentLink></td>
        </tr>)}</tbody>
      </table>
      <ListPages data={data} turn={value => update({ page: String(value) })} />
    </>}
    {!selected && <CaseChanges creating={creating} />}
    {selected ? <CaseDetail key={selected} id={selected} stock={stock} close={close} saved={saved}
      message={receipt?.id === selected ? `${receipt.afterSaleNo} · 已保存` : ""} direct={params.get("panel") || ""} />
      : creating && <NewCase key={id || sn} id={id} sn={sn} saleId={params.get("saleId") || ""} refund={refund} close={close} saved={saved} />}
  </>;
}
