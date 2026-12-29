import { useRef, useState } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";
import type { Backup } from "@/modules/data-management/backup";
import { usePageChanges } from "../../original-home/WorkPages";
import { managedDataChanged } from "../../original-home/workspace-updates";
import { operationBody } from "../inventory-operations";
import { ActionDialog } from "../WorkControls";
import { endpoint } from "./fields";

type Receipt = { backup?: Backup; warnings?: string[]; count?: number; inserted?: number; updated?: number; skipped?: number };
type Request = { path: string; method: "DELETE" | "POST" | "PATCH"; body: string };
export type Close = (refresh?: boolean) => void;

export function useDataWrite(dirty: boolean, close: Close) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Request>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  usePageChanges(!receipt && (dirty || busy || !!pending));

  async function send(request: Request) {
    if (lock.current || receipt) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await requestData<Receipt>(endpoint + request.path, { method: request.method, body: request.body,
        headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(90_000) });
      if (!result || (request.method === "DELETE" || request.path === "import") && !result.backup) throw new Error("回执缺失");
      setReceipt(result);
      setPending(undefined);
      managedDataChanged();
    } catch (reason) {
      if (reason instanceof RequestError && reason.status >= 400 && reason.status < 500 && reason.status !== 408) {
        setPending(undefined);
        setError(reason.message);
      } else {
        setPending(request);
        setError(`${reason instanceof Error ? reason.message : "未收到完整回执"}。重试将核对同一次操作。`);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function submit(path: string, method: Request["method"], payload: object) {
    return send(pending ?? { path, method, body: operationBody(payload, "") });
  }
  function dismiss() {
    if (busy) return;
    if (receipt || !(dirty || pending)) close(!!receipt);
    else setDiscard(true);
  }
  const confirmation = discard && <ActionDialog title={pending ? "操作结果待核实" : "放弃本次修改？"} onClose={() => setDiscard(false)} footer={<>
    <button className="desk-secondary" onClick={() => setDiscard(false)}>继续核对</button>
    <button className="work-tool" onClick={() => close(!!pending)}>放弃并关闭</button>
  </>}><p>{pending ? "关闭后请先查数据操作记录，确认是否已写入。" : "关闭后，本次未提交的内容将丢失。"}</p></ActionDialog>;
  return { busy, locked: busy || !!pending, pending, error, clear: () => setError(""), receipt, submit, dismiss, confirmation };
}

export function DataReceipt({ title, receipt, close }: { title: string; receipt: Receipt; close: Close }) {
  return <ActionDialog title={title} onClose={() => close(true)} footer={<button className="button button-primary work-action" onClick={() => close(true)}>完成</button>}>
    <div role="status" className="data-receipt">
      {receipt.inserted !== undefined && <p>新增 {receipt.inserted} 条 · 更新 {receipt.updated} 条 · 跳过 {receipt.skipped} 条</p>}
      {receipt.count !== undefined && <p>已处理 {receipt.count} 条记录</p>}
      {receipt.warnings?.map(note => <p key={note}>{note}</p>)}
      {receipt.backup && <p>已核验操作前备份<br />{receipt.backup.fileName}</p>}
      <p className="desk-note">可在「数据操作记录」中核对本次操作。</p>
    </div>
  </ActionDialog>;
}
