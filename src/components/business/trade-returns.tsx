import { ChevronRight, Plus, X } from "lucide-react";
import { useState } from "react";
import type { ReturnList, ReturnOrder, ReturnSources } from "@/modules/returns/read";
import type { SaleDesk, SaleDevice } from "@/modules/sales/types";
import { usePageRoute } from "../original-home/page-route";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { entryHref } from "../original-home/home-entries";
import { inventoryChanged, useWorkspaceData } from "../original-home/use-workspace-data";
import { ListPages, ListSearch } from "./ListTools";
import { ActionDialog, Choice, DialogFlow } from "./WorkControls";
import { CopyValue, DeviceNumbers } from "./CopyValue";
import { IdChoice, RequestState } from "./InventoryRequest";
import { money, saleLookup, validPrice } from "./sale-entry";
import { TradeEmpty } from "./trade-controls";
import { StockPicker } from "./StockPicker";
import { useOperation } from "./use-operation";

const stages = { "": "全部", returning: "退货中", completed: "已完成" };
const statusLabel = (key: string) => stages[key as keyof typeof stages] || "待核实";

type RequestProps = { initialId: string; close: () => void; saved: (result: ReturnOrder) => void };

function NewReturn(props: RequestProps) {
  const [seed, setSeed] = useState<{ sources: ReturnSources; initial?: SaleDevice }>();
  const sources = useWorkspaceData<ReturnSources>(seed ? null : "/api/returns?resource=sources");
  const initial = useWorkspaceData<Pick<SaleDesk, "items" | "rejected">>(!seed && props.initialId
    ? saleLookup("inventoryId", [props.initialId], true, "/api/returns") : null);
  if (seed) return <ReturnRequest {...props} {...seed} />;
  if (!sources.data || initial.loading || initial.error || initial.data?.rejected.length) {
    const current = !sources.data ? sources : initial;
    return <ActionDialog wide loading={current.loading} title="供应商退货申请" onClose={props.close}>
      <RequestState error={current.error || initial.data?.rejected[0]?.reason} retry={current.retry} />
    </ActionDialog>;
  }
  setSeed({ sources: sources.data, initial: initial.data?.items[0] });
  return null;
}

function ReturnRequest({ close, initial, sources, saved }: RequestProps & { sources: ReturnSources; initial?: SaleDevice }) {
  const [supplier, setSupplier] = useState(initial?.supplierId || (sources.suppliers.length === 1 ? sources.suppliers[0].id : ""));
  const [items, setItems] = useState<SaleDevice[]>(initial ? [initial] : []);
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(0);
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const operation = useOperation<ReturnOrder>();
  const total = items.reduce((sum, item) => sum + Math.round(item.purchasePrice * 100), 0) / 100;
  const name = sources.suppliers.find(row => row.id === supplier)?.name;
  const endpoint = `/api/returns?${new URLSearchParams({ supplierId: supplier })}`;
  function cancel() {
    if (operation.locked || pending) return;
    if (items.length || reason || refund || note) setDiscard(true);
    else close();
  }
  async function confirm() {
    if (!reason) return setError("请选择退货原因。");
    if (!validPrice(refund)) return setError("请填写非负退款金额，最多两位小数。");
    if (!items.length || !name) return setError("请先选择供应商和设备。");
    setError("");
    if (!review) return setReview(true);
    const result = await operation.submit("/api/returns", "POST", {
      supplierId: supplier, inventoryIds: items.map(item => item.id), returnReason: reason,
      refundAmount: Number(refund), returnDescription: note.trim(),
      expected: items.map(({ id, sn, warehouseId, purchasePrice, purchaseOrderId }) => ({ id, sn, warehouseId, purchasePrice, purchaseOrderId })),
    });
    if (result) saved(result);
  }
  return <ActionDialog wide title={review ? "核对供应商退货" : "供应商退货申请"} onClose={cancel} footer={<>
    <span className="purchase-return-total">{items.length} 台 · 原采购成本 {money(total)}</span>
    <button className="desk-secondary" disabled={operation.locked || pending > 0} onClick={() => review ? setReview(false) : cancel()}>{review ? "继续编辑" : "取消"}</button>
    <button className="button button-primary work-action" disabled={!items.length || operation.busy || pending > 0}
      onClick={confirm}>{operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : review ? "确认申请退货" : "核对退货"}</button>
  </>}>
    {(error || operation.error) && <p className="stock-warning" role="alert">{error || operation.error}</p>}
    {review ? <>
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{name}</dd></div><div><dt>退货原因</dt><dd>{reason}</dd></div>
        <div><dt>退款金额</dt><dd>{money(Number(refund))}</dd></div>
        {note && <div className="desk-wide"><dt>退货说明</dt><dd>{note}</dd></div>}
      </dl>
      <p className="trade-scope">确认申请后，这 {items.length} 台设备将移出在库清单，进入退供中。</p>
    </> : <>
      <div className="desk-fields">
        <label>采购供应商{items.length || pending ? <span className="trade-scope">{name}</span> :
          <IdChoice label="供应商" items={sources.suppliers} value={supplier} select={setSupplier} />}</label>
        <label>退货原因<Choice label="退货原因" options={["质量问题", "规格不符", "多余库存", "其他"]} value={reason} onChange={setReason} /></label>
        <label>退款金额（元）<input inputMode="decimal" placeholder="0.00" value={refund} onChange={event => setRefund(event.target.value)} /></label>
        <label>退货说明<input placeholder="补充退货原因或说明" value={note} onChange={event => setNote(event.target.value)} /></label>
      </div>
      <div className="trade-detail-bar"><h3>退货设备 · 已选 {items.length} 台</h3>
        {!!items.length && <button className="work-tool" onClick={() => setRefund(total.toFixed(2))}>按原采购价退款</button>}
      </div>
      {!name && <p className="desk-note">{sources.suppliers.length ? "选择采购供应商后，可跨采购单多选或扫码添加。" : "暂无可退供库存。"}</p>}
    </>}
    {name && <div hidden={review}>
      <StockPicker key={supplier} scope={{ endpoint, label: "可退供" }} warehouses={sources.warehouses}
        onPending={delta => setPending(value => value + delta)} selected={items.map(row => row.id)}
        add={rows => setItems(previous => [...previous, ...rows.filter(row => !previous.some(item => item.id === row.id))])} />
    </div>}
    {items.map(item => <div className="trade-line" key={item.id}>
      <span>{item.product}<small>SN <DeviceNumbers sn={item.sn} code={item.itemNumber} /></small><small><CopyValue label="采购单号" value={item.purchaseOrderNo} /> · {item.warehouseName}</small></span>
      <span>{money(item.purchasePrice)}</span>
      {!review && <button className="icon-button" aria-label={`移除 ${item.sn}`} onClick={() => setItems(items.filter(row => row.id !== item.id))}><X size={16} /></button>}
    </div>)}
    {discard && <ActionDialog title="放弃退货申请？" onClose={() => setDiscard(false)} footer={<>
      <button className="desk-secondary" onClick={close}>放弃申请</button>
      <button className="button button-primary work-action" onClick={() => setDiscard(false)}>继续编辑</button>
    </>}><p className="trade-scope">本次录入的退货信息和所选 {items.length} 台设备将被清空。</p></ActionDialog>}
  </ActionDialog>;
}

function ReturnDetail({ id, close, saved }: { id: string; close: () => void; saved: RequestProps["saved"] }) {
  const { state } = useWorkPages();
  const { canOpen } = useSession();
  const { data, error, retry } = useWorkspaceData<ReturnOrder>(`/api/returns?id=${encodeURIComponent(id)}`);
  const [review, setReview] = useState<ReturnOrder>();
  const operation = useOperation<ReturnOrder>();
  const order = review || data;
  function back() {
    if (!operation.locked) setReview(undefined);
  }
  async function complete() {
    const result = await operation.submit("/api/returns", "PATCH", { id, action: "complete" });
    if (result) {
      setReview(undefined);
      saved(result);
    }
  }
  return <ActionDialog wide title={review ? "完成退货" : `退货单 ${order?.returnNo ?? ""}`} copyNumber={review ? undefined : order?.returnNo} onClose={review ? back : close}
    footer={order?.status === "returning" && (review ? <>
      <button className="desk-secondary" disabled={operation.locked} onClick={back}>返回核对</button>
      <button className="button button-primary work-action" disabled={operation.busy} onClick={complete}>
        {operation.busy ? "正在提交…" : operation.retrying ? "重试原请求" : "确认完成退货"}</button>
    </> : <button className="button button-primary work-action" disabled={!order.itemCount} onClick={() => setReview(order)}>完成退货</button>)}>
    {!order ? <RequestState error={error} retry={retry} /> : <>
      {operation.error && <p className="stock-warning" role="alert">{operation.error}</p>}
      {review && <p className="trade-scope">请确认供应商已收妥全部 {order.itemCount} 台设备，退款金额为 {money(order.refundAmount)}。确认后整单转为已退供。</p>}
      <dl className="trade-summary">
        <div><dt>供应商</dt><dd>{order.supplierName}</dd></div><div><dt>退货原因</dt><dd>{order.returnReason}</dd></div>
        <div><dt>退款金额</dt><dd>{money(order.refundAmount)}</dd></div>
        {order.returnDescription && <div><dt>退货说明</dt><dd>{order.returnDescription}</dd></div>}
      </dl>
      <h3 className="trade-scope">{order.actor} · {order.createdAt} · {statusLabel(order.status)} · {order.itemCount} 台</h3>
      {order.completedAt && <p className="desk-note">完成时间 {order.completedAt}</p>}
      {!order.itemCount && <p role="alert" className="stock-warning">退货单缺少设备明细，请核对原始单据。</p>}
      {order.items.map((item, index) => <div className="trade-line" key={index}>
        <span>{item.product}<small>{item.warehouseName}</small>
          {canOpen("inventory") && item.inventoryId && !review ? <><IntentLink className="profile-link" href={detailAddress(state.pages,"inventory",item.inventoryId)}>SN {item.sn}</IntentLink>
            <CopyValue label="SN" value={item.sn} iconOnly /></> : <small>SN <CopyValue label="SN" value={item.sn} /></small>}
        </span>
        <span>{!review && item.purchaseOrderId && <IntentLink className="profile-link" href={detailAddress(state.pages,"orders",item.purchaseOrderId)}>{item.purchaseOrderNo}</IntentLink>}
          <CopyValue label="采购单号" value={item.purchaseOrderNo} iconOnly={!review && !!item.purchaseOrderId} /><small>来源采购单</small></span>
        <span>{item.purchasePrice == null ? "—" : money(item.purchasePrice)}<small>原采购价</small></span>
      </div>)}
    </>}
  </ActionDialog>;
}

export function SupplierReturns() {
  const { params, page: sourcePage } = usePageRoute();
  const { receive } = useWorkPages();
  const status = params.get("status") || "";
  const page = params.get("page") || "";
  const search = params.get("search") || "";
  const recordId = params.get("recordId");
  const initialId = params.get("inventoryId") || "";
  const creating = !!initialId || params.get("action") === "new";
  const [message, setMessage] = useState("");
  usePageChanges(creating);
  const query = new URLSearchParams({ status, search, page });
  const { data, error, retry } = useWorkspaceData<ReturnList>(`/api/returns?${query}`);
  function change(fields: Record<string, string>) {
    window.history.replaceState(null, "", entryHref("returns", { status, search, page, ...fields }));
  }
  function saved(order: ReturnOrder) {
    setMessage(`${order.returnNo} · ${statusLabel(order.status)} · ${order.itemCount} 台`);
    receive(sourcePage, entryHref("returns", { status, search, page, recordId: order.id }));
    inventoryChanged();
  }
  return <>
    <div className="work-toolbar trade-toolbar">
      <div className="work-tabs" role="group" aria-label="退货进度">
        {Object.entries(stages).map(([value, label]) => <button key={value} type="button" aria-pressed={value === status}
          onClick={() => change({ status: value, page: "" })}>{label}</button>)}
      </div>
      <ListSearch value={search} change={search => change({ search, page: "" })} placeholder="供应商、单号或 SN" />
      <button className="button button-primary work-action" onClick={() => change({ action: "new" })}><Plus size={17} />新建退货</button>
    </div>
    {message && <div className="purchase-result" role="status"><span>{message}</span></div>}
    {!data ? <RequestState error={error} retry={retry} /> : !data.total ? (search ? <TradeEmpty reset={() => change({ search: "", page: "" })} /> :
      <p className="work-empty" role="status">{status === "returning" ? "暂无退货中的单据" : status === "completed" ? "暂无已完成的退货单" : "暂无供应商退货单"}</p>) : <>
      <table className="work-table trade-ledger">
        <thead><tr><th>供应商 / 退货单号</th><th className="trade-extra">退货原因</th><th className="trade-date">申请日期</th>
          <th className="trade-quantity">退货数量</th><th className="trade-money">退款金额</th><th>进度</th></tr></thead>
        <tbody>{data.items.map(row => <tr key={row.id}>
          <td><button type="button" className="trade-open" onClick={() => change({ recordId: row.id })}>
            <strong>{row.supplierName}</strong></button>
            <small><CopyValue label="退货单号" value={row.returnNo} /></small>
            <small className="trade-mobile">{row.itemCount} 台 · {money(row.refundAmount)}</small>
          </td>
          <td className="trade-extra">{row.returnReason}</td><td className="trade-date">{row.createdAt.slice(0, 10)}</td>
          <td className="trade-quantity">{row.itemCount} 台</td><td className="trade-money">{money(row.refundAmount)}</td>
          <td>{statusLabel(row.status)}<ChevronRight size={15} aria-hidden="true" /></td>
        </tr>)}</tbody>
      </table>
      <ListPages data={data} turn={value => change({ page: String(value) })} />
    </>}
    {creating ? <DialogFlow><NewReturn key={initialId} initialId={initialId} close={() => change({})} saved={saved} /></DialogFlow>
      : recordId && <ReturnDetail key={recordId} id={recordId} close={() => change({})} saved={saved} />}
  </>;
}
