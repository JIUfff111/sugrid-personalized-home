import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { useState } from "react";
import type { TransferCandidates, TransferPreview, TransferReceipt } from "@/modules/transfers/types";
import { usePageRoute } from "../original-home/page-route";
import { IntentLink } from "../original-home/IntentLink";
import { useWorkspaceData } from "../original-home/use-workspace-data";
import { ListSearch } from "./ListTools";
import { ActionDialog } from "./WorkControls";
import { IdChoice, RequestState, Submit, useInventoryWrite, usePreview, WriteError } from "./InventoryRequest";
import { sameDevices, transferIssue, transferReceiptAddress } from "./inventory-operations";

const path = "/api/transfers";

export function TransferPages({ data, turn }: { data: { page: number; totalPages: number; total: number }; turn: (value: number) => void }) {
  return <div className="stock-pages">
    <span>共 {data.total} 条</span>
    <button className="icon-button" aria-label="上一页" disabled={data.page <= 1} onClick={() => turn(data.page - 1)}><ChevronLeft size={16} /></button>
    <span>{data.page} / {data.totalPages || 1}</span>
    <button className="icon-button" aria-label="下一页" disabled={data.page >= data.totalPages} onClick={() => turn(data.page + 1)}><ChevronRight size={16} /></button>
  </div>;
}

function TransferReview({ data, target, note }: { data: TransferPreview; target: string; note: string }) {
  const machines = new Map(data.items.map(row => [row.id, row]));
  const destination = data.targets.find(row => row.id === target);
  return <>
    <p className="desk-note">已核对 {data.items.length} 台，每个来源仓生成一张申请，提交后设备进入调拨占用。</p>
    {note && <p className="transfer-remark">备注　{note}</p>}
    {data.batches.map(batch => <section className="transfer-group" key={batch.sourceWarehouseId}>
      <div className="desk-caption transfer-summary">
        <strong>{machines.get(batch.inventoryIds[0])?.sourceWarehouseName} → {destination?.name}</strong><small>{batch.inventoryIds.length} 台</small>
      </div>
      <ul className="transfer-units">{batch.inventoryIds.map(id => {
        const item = machines.get(id)!;
        return <li key={id}><span>{item.brand} {item.model}<small>{item.itemNumber}</small></span><span>{item.sn}</span></li>;
      })}</ul>
    </section>)}
  </>;
}

export function NewTransfer({ initial, close, done, onOpenReceipt }: {
  initial: string[]; close: () => void; done: (ids: string[]) => void; onOpenReceipt?: () => void;
}) {
  const { page: origin } = usePageRoute();
  const transferPage = origin.entry === "transfer" ? origin.href : undefined;
  const [picked, setPicked] = useState(() => [...new Set(initial)]);
  const [target, setTarget] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [review, setReview] = useState(false);
  const [remark, setRemark] = useState("");
  const write = useInventoryWrite<TransferReceipt>(path);
  const limit = picked.length > 200;
  const query = new URLSearchParams({ resource: "machines", search: search.trim(), page: String(page), pageSize: "20" });
  const candidates = useWorkspaceData<TransferCandidates>(review || limit ? null : `${path}?${query}`);
  const selection = usePreview<TransferPreview>(path, picked.length && !limit ? { inventoryIds: picked } : null);
  const final = usePreview<TransferPreview>(path, review && selection.data ? {
    batches: selection.data.batches, targetWarehouseId: target,
  } : null);
  const result = review ? final : selection;
  const data = result.data;
  const issue = data ? transferIssue(picked, data, target) : "";
  const blocked = data?.items.filter(row => !row.eligible) ?? [];
  const destinations = (selection.data?.targets ?? candidates.data?.targets ?? []).filter(row =>
    !selection.data?.items.some(machine => machine.sourceWarehouseId === row.id));
  const back = () => {
    if (write.locked) return;
    if (review && !write.receipt) {
      if (issue || final.error || write.error) selection.retry();
      write.clear();
      setReview(false);
    } else close();
  };
  const recheck = () => {
    setReview(false);
    write.clear();
    selection.retry();
    candidates.retry();
  };
  function remove(ids: string[]) {
    setPicked(current => current.filter(id => !ids.includes(id)));
    recheck();
  }
  async function submit() {
    if (!final.data || issue) return;
    const { batches, revisions } = final.data;
    const receipt = await write.submit({ action: "create", batches, revisions, targetWarehouseId: target, remark: remark.trim() }, value =>
      sameDevices(picked, value.inventoryIds) && value.transfers.length === batches.length && batches.every(batch => value.transfers.some(order =>
        order.id && order.transferNo && order.sourceWarehouseId === batch.sourceWarehouseId && order.targetWarehouseId === target
        && sameDevices(batch.inventoryIds, order.items.map(row => row.inventoryId)))));
    if (receipt) done(receipt.inventoryIds);
  }
  if (write.receipt) return <ActionDialog title="调拨申请已提交" onClose={close} footer={<button className="desk-secondary" onClick={close}>完成</button>}>
    <p className="desk-note" role="status">已生成 {write.receipt.transfers.length} 张待审批申请，共 {write.receipt.inventoryIds.length} 台。</p>
    {write.receipt.transfers.map(order => <IntentLink className="stock-definition" key={order.id}
      href={transferReceiptAddress(transferPage, order.id)} replace={!!transferPage} onNavigate={onOpenReceipt}>
      <strong>{order.transferNo}</strong><span>{order.sourceWarehouseName} → {order.targetWarehouseName} · {order.itemCount} 台</span><ChevronRight size={16} />
    </IntentLink>)}
  </ActionDialog>;
  if (limit) return <ActionDialog title="发起调拨" onClose={close} footer={<button className="desk-secondary" onClick={close}>返回选择</button>}>
    <p className="transfer-warning" role="alert">已选 {picked.length} 台，调拨上限为 200 台，请减少选择。</p>
  </ActionDialog>;
  return <ActionDialog wide title={review ? "核对调拨申请" : "发起调拨"} onClose={back} footer={<>
    <span className="desk-note transfer-count" role="status">已选 {picked.length} 台{data && ` · ${data.batches.length} 批`}</span>
    {review ? <>
      <button className="desk-secondary" onClick={back} disabled={write.locked}>继续编辑</button>
      {data && !issue && <Submit write={write} label={`生成 ${data.batches.length} 张申请`} confirm={submit} />}
    </> : <button className="button button-primary work-action" disabled={!data || !!issue} onClick={() => {
      final.retry();
      setReview(true);
    }}>核对调拨</button>}
  </>}>
    <WriteError error={write.error} retry={recheck} />
    {!review && <div className="desk-fields">
      <label>调入仓<IdChoice label="调入仓" items={destinations} value={target} select={setTarget} /></label>
      <label>备注<input value={remark} maxLength={500} onChange={event => setRemark(event.target.value)} placeholder="选填" /></label>
    </div>}
    {!!picked.length && !data && <RequestState {...result} message="正在核查来源仓与调拨资格…" />}
    {!review && selection.error && !!picked.length && <div className="desk-actions">
      <button className="desk-secondary" onClick={() => remove(picked.slice(-1))}>移除最后一台</button>
      <button className="desk-secondary" onClick={() => remove(picked)}>清空调拨清单</button>
    </div>}
    {data && review && !issue ? <TransferReview data={data} target={target} note={remark.trim()} /> : data && <section className="transfer-selection">
      <div className="desk-caption"><strong>调拨清单</strong><button className="desk-secondary" onClick={recheck}>重新预检</button>
        {!!blocked.length && <button className="desk-secondary" onClick={() => remove(blocked.map(row => row.id))}>移除 {blocked.length} 台受限设备</button>}
      </div>
      {issue && <p role="alert" className="transfer-warning">{issue}</p>}
      <div className="inventory-machine-list">{data.items.map(row => <div className="transfer-item" key={row.id}>
        <span>{row.model || "不可用设备"}<small>{[row.itemNumber, row.sn].filter(Boolean).join(" · ") || row.id}</small></span>
        <span>{row.sourceWarehouseName}{row.reason && <small className="transfer-warning">{row.reason}</small>}</span>
        <button aria-label={`移除 ${row.sn || row.id}`} onClick={() => remove([row.id])}><X size={15} />移除</button>
      </div>)}</div>
    </section>}
    {!review && <>
      <div className="transfer-picker"><h3 className="desk-lead">添加设备</h3><ListSearch placeholder="查找型号、编号或 SN" value={search}
        change={value => { setPage(1); setSearch(value); }} /></div>
      {!candidates.data ? <RequestState {...candidates} /> : <>
        {candidates.data.items.map(item => {
          const added = picked.includes(item.id);
          return <button className="transfer-item" key={item.id} disabled={!item.eligible || added || picked.length >= 200}
            onClick={() => {
              if (target === item.sourceWarehouseId) setTarget("");
              setPicked(current => [...new Set([...current, item.id])]);
            }}>
            <span>{item.model}<small>{[item.itemNumber, item.sn].filter(Boolean).join(" · ")}</small></span>
            <span>{item.sourceWarehouseName}{item.reason && <small>{item.reason}</small>}{added && <small>已选</small>}</span>
            {item.eligible && !added && <Plus size={16} aria-hidden />}
          </button>;
        })}
        {!candidates.data.total ? <p className="desk-note" role="status">没有匹配的设备</p> : <TransferPages data={candidates.data} turn={setPage} />}
      </>}
    </>}
  </ActionDialog>;
}
