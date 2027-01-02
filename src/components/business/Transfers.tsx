import { ArrowRight, ChevronRight, Plus } from "lucide-react";
import { useState } from "react";
import { productName } from "@/lib/product";
import type { TransferAction, TransferList, TransferOrder, TransferStatus } from "@/modules/transfers/types";
import { usePageRoute } from "../original-home/page-route";
import { IntentLink } from "../original-home/IntentLink";
import { useSession } from "../original-home/SessionProvider";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { usePageChanges, useWorkPages } from "../original-home/WorkPages";
import { detailAddress } from "../original-home/work-pages";
import { ListPages, ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { CopyValue } from "./CopyValue";
import { RequestState, Submit, useInventoryWrite, WriteError } from "./InventoryRequest";
import { availableActions, inventoryPermissions, nextStatus, stages } from "./inventory-operations";
import { NewTransfer } from "./TransferForm";

const statuses = Object.keys(stages) as TransferStatus[];
const progress: TransferStatus[] = ["pending", "approved", "in_transit", "completed"];
const commands: Record<TransferAction, { label: string; consequence: string }> = {
  approve: { label: "批准申请", consequence: "批准后进入待发运，设备继续由来源仓保管。" },
  reject: { label: "驳回申请", consequence: "驳回后结束调拨，释放本单全部设备。" },
  cancel: { label: "取消调拨", consequence: "取消后结束调拨，释放本单全部设备。" },
  start_transit: { label: "确认发运", consequence: "请确认设备已全部发出。发运后计入在途，只能继续签收。" },
  complete: { label: "确认签收", consequence: "请确认调入仓已验收全部设备。签收后归入调入仓，恢复普通在库。" },
};

function OrderSummary({ order, review }: { order: TransferOrder; review?: boolean }) {
  const { state } = useWorkPages();
  const position = progress.indexOf(order.status);
  return <>
    <div className="desk-caption transfer-summary"><strong>{order.sourceWarehouseName} → {order.targetWarehouseName}</strong><small>{order.itemCount} 台</small></div>
    <p className="desk-note">{order.createdByName} · {order.createdAt} 发起</p>
    {order.approvedAt && <p className="desk-note">{order.approvedByName} · {order.approvedAt} 审批</p>}
    {order.completedAt && <p className="desk-note">{order.completedAt} 签收</p>}
    {order.remark && <p className="transfer-remark">备注　{order.remark}</p>}
    {position < 0 ? <p className="transfer-stopped" role="status">{stages[order.status]} · 已解除设备占用</p> :
      <ol className="transfer-stages" aria-live="polite">{progress.map((key, index) =>
        <li aria-current={index === position ? "step" : undefined} data-done={index < position} key={key}>{stages[key]}</li>)}</ol>}
    <h3 className="desk-lead">设备明细</h3>
    {order.items.length !== order.itemCount && <p role="alert" className="stock-warning">设备明细不完整，请重新读取。</p>}
    <ul className="transfer-units">{order.items.map(item => <li key={item.inventoryId}>
      <span>{productName(item)}<small><CopyValue label="设备编号" value={item.itemNumber} /></small></span>
      <span>{!review && <IntentLink className="profile-link" href={detailAddress(state.pages, "inventory", item.inventoryId)}>{item.sn}</IntentLink>}
        <CopyValue label="SN" value={item.sn} iconOnly={!review} /></span>
    </li>)}</ul>
  </>;
}

type Decision = { order: TransferOrder; action: TransferAction };

function ConfirmTransfer({ order, action, close, reload, done }: Decision & { close: () => void; reload: () => void; done: (order: TransferOrder) => void }) {
  const write = useInventoryWrite<TransferOrder>("/api/transfers", "PATCH");
  const command = commands[action];
  const submit = async () => {
    const result = await write.submit({ id: order.id, action, expectedRevision: order.revision },
      value => value.id === order.id && value.status === nextStatus[action] && !!value.revision);
    if (result) done(result);
  };
  return <ActionDialog wide title={`${command.label} · ${order.transferNo}`} copyNumber={order.transferNo} onClose={() => !write.locked && close()} footer={<>
    <button className="desk-secondary" disabled={write.locked} onClick={close}>返回详情</button>
    <Submit write={write} label={command.label} confirm={submit} />
  </>}>
    <WriteError error={write.error} retry={reload} label="读取最新调拨单" />
    <p className="transfer-intent" role="status">整单 {order.itemCount} 台。{command.consequence}</p>
    <OrderSummary order={order} review />
  </ActionDialog>;
}

function TransferDialog({ query, close, admin, initial }: { query: string; close: () => void; admin: boolean; initial?: string[] }) {
  const { change } = useWorkPages();
  const { page } = usePageRoute();
  const [submitted, setSubmitted] = useState(false);
  const [decision, setDecision] = useState<Decision>();
  const [notice, setNotice] = useState("");
  const { data, error, retry } = useWorkspaceData<TransferOrder>(query ? `/api/transfers?${query}` : null);
  usePageChanges((!!initial && !submitted) || !!decision);
  if (initial) return <NewTransfer initial={initial} close={close} done={() => {
    setSubmitted(true);
    change(page.id, false);
  }} />;
  if (!query) return null;
  if (decision) return <ConfirmTransfer {...decision} close={() => setDecision(undefined)} reload={() => { setDecision(undefined); retry(); }}
    done={result => {
      setNotice(`${result.transferNo} · ${stages[result.status]}`);
      setDecision(undefined);
      change(page.id, false);
    }} />;
  const options = data ? availableActions(data, admin) : [];
  return <ActionDialog title={data?.transferNo || "调拨单详情"} copyNumber={data?.transferNo} onClose={close} wide footer={<>
    {!options.length && <button className="desk-secondary" onClick={close}>返回列表</button>}
    {data && options.map((action, index) => <button key={action} className={index ? "desk-secondary" : "button button-primary work-action"}
      onClick={() => setDecision({ order: data, action })}>{commands[action].label}</button>)}
  </>}>
    {notice && <p className="desk-note" role="status">已提交成功 · {notice}</p>}
    {data ? <OrderSummary order={data} /> : <RequestState retry={retry} error={error} />}
  </ActionDialog>;
}

export function Transfers() {
  const { params } = usePageRoute();
  const { user } = useSession();
  const rights = inventoryPermissions(user);
  const status = statuses.find(key => key === params.get("status")) || "all";
  const search = params.get("search") || params.get("sn") || "";
  const query = new URLSearchParams({ status, search: search.trim(), page: params.get("page") || "1", pageSize: "20" });
  const { data, error, retry } = useWorkspaceData<TransferList>(rights.transfer ? `/api/transfers?${query}` : null);
  const selected = params.get("transferId");
  const transferNo = params.get("transferNo");
  const ids = params.get("ids");
  const creating = !!ids || selected === "new";
  const detail = selected ? new URLSearchParams({ id: selected }) : transferNo ? new URLSearchParams({ transferNo }) : null;
  const detailQuery = creating ? "" : detail?.toString() || "";

  function navigate(changes: Record<string, string>, push = false) {
    const url = new URL(window.location.href);
    for (const key of ["transferId", "transferNo", "ids"]) url.searchParams.delete(key);
    if ("search" in changes || "status" in changes) {
      url.searchParams.delete("page");
      url.searchParams.delete("sn");
    }
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }
  const close = () => navigate({});
  if (!rights.transfer) return <p className="work-empty" role="alert">当前账号无调拨权限。</p>;
  return <>
    <div className="work-toolbar transfer-toolbar">
      <div className="work-tabs" role="group" aria-label="调拨状态">
        <button aria-pressed={status === "all"} onClick={() => navigate({ status: "", search })}>全部</button>
        {statuses.map(key => <button key={key} aria-pressed={status === key} onClick={() => navigate({ status: key, search })}>{stages[key]}</button>)}
      </div>
      <ListSearch placeholder="筛选单号、仓库或 SN" value={search} change={value => navigate({ search: value })} />
      <button className="button button-primary work-action" onClick={() => navigate({ transferId: "new" }, true)}><Plus size={16} />发起调拨</button>
    </div>
    {!data ? <div className="work-empty"><RequestState error={error} retry={retry} /></div> : data.total ? <>
      <div className="transfer-list">
        {data.items.map(row => <button key={row.id} onClick={() => navigate({ transferId: row.id }, true)}>
          <span className="transfer-route">{row.sourceWarehouseName}<ArrowRight size={17} />{row.targetWarehouseName}</span>
          <span>{row.transferNo}<small>{row.createdAt}</small></span>
          <span>{row.itemCount} 台<small>{row.items[0]?.model}{row.items.some(item => item.model !== row.items[0]?.model) && " 等"}</small></span>
          <span>{stages[row.status]}<ChevronRight size={16} /></span>
        </button>)}
      </div>
      <ListPages data={data} turn={value => navigate({ page: String(value) })} />
    </> : <div className="work-empty" role="status">{search || status !== "all" ? <>
      没有符合条件的调拨单<button onClick={() => navigate({ search: "", status: "" })}>清空筛选</button>
    </> : "暂无调拨单"}</div>}
    <TransferDialog key={creating ? `new:${ids || ""}` : detailQuery} query={detailQuery}
      initial={creating ? (ids || "").split(",").map(value => value.trim()).filter(Boolean) : undefined}
      close={close} admin={rights.admin && !!data?.canManage} />
  </>;
}
