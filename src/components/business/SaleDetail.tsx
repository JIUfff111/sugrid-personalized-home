import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { SaleReceipt, SalesDetail, SalesOrder, SalesRecords as Records } from "@/modules/sales/types";
import { movementLabel } from "@/modules/inventory/movement-label";
import { entryHref } from "../original-home/home-entries";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { ActionDialog } from "./WorkControls";
import { CopyValue, DeviceNumbers } from "./CopyValue";
import { ListSearch } from "./ListTools";
import { money } from "./sale-entry";
import { useOperation } from "./use-operation";

const api = "/api/sales/records";
const resolution: Record<string, string> = { repair: "维修", exchange: "换货", customer_return: "客户退货" };
const progress: Record<string, string> = { created: "待签收", received: "已签收", processing: "处理中", resolved: "已办结", cancelled: "已取消" };

function CancelSale({ order, close, done }: { order: SalesOrder; close: () => void; done: () => void }) {
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const operation = useOperation<SaleReceipt>();
  async function confirm() {
    if (!review) return setReview(true);
    const result = await operation.submit("/api/sales", "PATCH", { action: "cancel", id: order.id, reason: reason.trim() });
    if (result) {
      done();
      inventoryChanged();
    }
  }
  return <ActionDialog title={review ? "核对销售撤销" : "撤销销售"} onClose={() => { if (!operation.locked) close(); }} footer={<>
    <button className="desk-secondary" disabled={operation.locked} onClick={() => review ? setReview(false) : close()}>{review ? "继续编辑" : "返回详情"}</button>
    <button disabled={operation.busy || !reason.trim()} className="button button-primary work-action" onClick={confirm}>
      {operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : review ? "确认撤销" : "核对撤销"}
    </button>
  </>}>
    <p className="trade-scope">{order.recordNo} · {order.saleChannel} · {order.quantity} 台 · {money(order.amount)}</p>
    <p className="desk-note">整单撤销后，以下设备将恢复到销售前的库存状态。已完成的硬件变更会保留。</p>
    {order.items.map(item => <p className="trade-line" key={item.id}>{item.product} · {item.sn} · {money(item.sellingPrice)}</p>)}
    {review ? <p className="trade-scope">撤销原因　{reason.trim()}</p>
      : <div className="desk-fields"><label className="desk-wide">撤销原因<textarea rows={2} required placeholder="请填写整单撤销原因" value={reason} onChange={event => setReason(event.target.value)} /></label></div>}
    {operation.error && <p className="sale-warning" role="alert">{operation.error}</p>}
  </ActionDialog>;
}

export function SaleDetail({ id, close, back }: { id: string; close: () => void; back?: () => void }) {
  const { state } = useWorkPages();
  const { canOpen } = useSession();
  const { data, error, retry } = useWorkspaceData<SalesDetail>(`${api}?id=${encodeURIComponent(id)}`);
  const [cancelling, setCancelling] = useState<SalesOrder>();
  const [revoked, setRevoked] = useState(false);
  if (cancelling) return <CancelSale order={cancelling} close={() => setCancelling(undefined)}
    done={() => { setCancelling(undefined); setRevoked(true); }} />;
  if (!data) return <ActionDialog title="销售单详情" onClose={close}>
    {revoked && <p role="status" className="desk-note">整单已撤销</p>}
    {error ? <div role="alert" className="work-empty">{error}<button onClick={retry}>重新读取</button></div>
      : <p role="status">正在读取销售单…</p>}
  </ActionDialog>;
  const { order, movements, afterSales, cancelBlocked } = data;
  const soldSerials = new Map(order.items.map(item => [item.inventoryId, item.sn]));
  const cancelled = order.status === "cancelled";
  const reversible = !cancelled && !cancelBlocked;
  return <ActionDialog wide title={`销售单 ${order.recordNo}`} copyNumber={order.recordNo} onClose={close} footer={<>
    {back && <button className="desk-secondary" onClick={back}>返回出库历史</button>}
    {back && reversible && <button className="desk-secondary" onClick={() => setCancelling(order)}>撤销销售</button>}
    {!back && reversible && <IntentLink className="desk-secondary" href={entryHref("sale", { history: order.id })}>在出库历史中办理撤销</IntentLink>}
    <button className="button button-primary work-action" onClick={close}>完成</button>
  </>}>
    <dl className="trade-summary">
      <div><dt>销售渠道</dt><dd>{order.saleChannel}</dd></div>
      <div><dt>销售订单号</dt><dd><CopyValue label="销售订单号" value={order.saleOrderNo} fallback="—" /></dd></div>
      <div><dt>运单号 / 交付</dt><dd><CopyValue label="运单号" value={order.trackingNo} fallback="—" /></dd></div>
      <div><dt>成交金额</dt><dd>{money(order.amount)}</dd></div>
      <div><dt>出库成本</dt><dd>{money(order.cost)}</dd></div>
      <div><dt>出库毛利</dt><dd>{money(order.profit)}</dd></div>
    </dl>
    <h3 className="trade-scope">{order.saleDate} · {order.actorName} · {cancelled ? "已撤销" : "有效销售"} · {order.quantity} 台</h3>
    {order.remark && <p className="desk-note">整单备注　{order.remark}</p>}
    {cancelled && <p className="desk-note" role="status">已撤销 · {order.cancelledAt} {order.cancelReason}</p>}
    {order.transactionType === "rental_buyout" && <p className="desk-note">租赁买断　{order.buyoutBuyerName} {order.buyoutSource}</p>}
    {!cancelled && cancelBlocked && <p className="desk-note">{cancelBlocked}</p>}
    {order.items.map(item => <div className="trade-line sale-detail-line" key={item.id}>
      <span>{item.product}<small><DeviceNumbers code={item.itemNumber} sn={item.sn} />{item.warehouseName && ` · ${item.warehouseName}`}</small>
        {item.assetChange && <small>原配置　{item.assetChange.before.ram} · {item.assetChange.before.storage}</small>}
        <small>{item.assetChange && "出库配置　"}{item.config}</small>
        {item.remark && <small>设备备注　{item.remark}</small>}
      </span>
      {item.itemType === "exchange" ? <span>换货交付<small>另计 1 台</small></span> : <span>{money(item.sellingPrice)}<small>成本 {money(item.purchasePrice)}</small><small>毛利 {money(item.profit)}</small></span>}
      {item.inventoryId && <div className="desk-actions">
        {canOpen("devices") && <IntentLink href={detailAddress(state.pages, "inventory", item.inventoryId)}>查看设备</IntentLink>}
        {!cancelled && <IntentLink href={entryHref("service", { action: "new", inventoryId: item.inventoryId, saleId: order.id })}>核对售后</IntentLink>}
      </div>}
    </div>)}
    {!!afterSales.length && <h3 className="trade-scope">关联售后</h3>}
    {afterSales.map(record => <div className="trade-line" key={record.id}>
      <span><IntentLink className="profile-link" href={entryHref("service", { recordId: record.id })}>{record.afterSaleNo}</IntentLink>
        <CopyValue iconOnly label="售后单号" value={record.afterSaleNo} />
        <small><CopyValue label="SN" value={record.sn} />{record.replacementSn && <> → <CopyValue label="替换机 SN" value={record.replacementSn} /></>}</small></span>
      <span>{resolution[record.resolutionType] || record.resolutionType} · {progress[record.status] || record.status}</span>
    </div>)}
    {!!movements.length && <h3 className="trade-scope">设备流转</h3>}
    {movements.map(row => <div className="trade-line sale-detail-line" key={row.id}>
      <span>{movementLabel(row.movementType)} · <CopyValue label="SN" value={row.sn || soldSerials.get(row.inventoryId)} /><small>{[row.fromWarehouseName, row.toWarehouseName].filter(Boolean).join(" → ")}</small>
        {row.note && <small>{row.note}</small>}</span>
      <span>{row.createdAt}<small>{row.actorName}</small></span>
    </div>)}
  </ActionDialog>;
}

export function RecentSales({ id, close }: { id?: string; close: () => void }) {
  const [record, setRecord] = useState(id);
  const [search, setSearch] = useState("");
  const { data, loading, error, retry } = useWorkspaceData<Records>(record ? null : `${api}?${new URLSearchParams({ view: "orders", search, pageSize: "20" })}`);
  if (record) return <SaleDetail id={record} back={() => setRecord(undefined)} close={close} />;
  return <ActionDialog title="出库历史" wide onClose={close}>
    <div className="trade-picker"><ListSearch value={search} change={setSearch} placeholder="销售单号、物流单号、型号或 SN" /></div>
    {loading && <p className="desk-note" role="status">正在读取出库历史…</p>}
    {error && <div className="work-empty" role="alert">{error}<button onClick={retry}>重新读取</button></div>}
    {data && <p className="desk-note">共 {data.total} 张{data.total > 20 && " · 显示最近 20 张"}</p>}
    {data?.items.map(order => "items" in order && <button key={order.id} className="trade-line trade-model" onClick={() => setRecord(order.id)}>
      <span>{order.recordNo} · {order.saleChannel}<small>{order.saleDate} · {order.saleOrderNo} · {order.quantity} 台</small></span>
      <span>{money(order.amount)}<small>{order.status === "cancelled" ? "已撤销" : "有效销售"}</small></span><ChevronRight size={15} />
    </button>)}
  </ActionDialog>;
}
