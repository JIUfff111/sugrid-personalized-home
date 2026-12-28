import { useEffect, useRef, useState } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";
import type { BlockedMachine } from "@/modules/inventory/action-types";
import { inventoryChanged } from "../original-home/use-workspace-data";
import { Choice } from "./WorkControls";
import { operationBody } from "./inventory-operations";
import "./inventory-operations.css";

const headers = { "Content-Type": "application/json" };

export function IdChoice({ label, items, value, select }: {
  label: string; items: { id: string; name: string }[]; value: string; select: (id: string) => void;
}) {
  const names = new Map<string, number>();
  for (const row of items) names.set(row.name, (names.get(row.name) ?? 0) + 1);
  const labels = items.map(row => names.get(row.name) === 1 ? row.name : `${row.name} · ${row.id}`);
  return <Choice label={label} options={labels} value={labels[items.findIndex(row => row.id === value)] || ""}
    placeholder={value ? "原选项不可用" : items.length ? `选择${label}` : `暂无${label}`}
    onChange={name => select(items[labels.indexOf(name)].id)} />;
}

type Preview<T> = { key: string; revision: number; data?: T; error?: string };

// A preview belongs to the exact selection. Keep its revisions stable while the operator
// checks the results or temporarily switches work pages.
export function usePreview<T>(path: string, payload: object | null) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Preview<T>>();
  const body = payload ? JSON.stringify({ action: "preview", ...payload }) : "";
  const key = `${path}:${body}`;
  const current = result?.key === key && result.revision === revision ? result : undefined;
  useEffect(() => {
    if (!body || current) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    requestData<T>(path, { method: "POST", headers, body, signal }).then(data => {
      if (!controller.signal.aborted) setResult({ key, revision, data });
    }).catch(reason => {
      if (!controller.signal.aborted) setResult({ key, revision, error: reason instanceof Error ? reason.message : "预检失败" });
    });
    return () => controller.abort();
  }, [body, current, path, key, revision]);
  return { data: current?.data, error: current?.error, loading: !!body && !current, retry: () => setRevision(count => count + 1) };
}

type Failure = { message: string; blocked?: BlockedMachine[]; conflict: boolean; definitionChanged?: boolean };

export function useInventoryWrite<T>(path: string, method: "POST" | "PATCH" = "POST") {
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState<Failure>();
  const [receipt, setReceipt] = useState<T>();

  async function submit(payload: object, validate: (data: T) => boolean) {
    if (writing.current || receipt || error?.conflict) return;
    writing.current = true;
    setBusy(true);
    setError(undefined);
    const body = operationBody(payload, pending);
    let result: T;
    try {
      result = await requestData<T>(path, { method, body, headers, signal: AbortSignal.timeout(30_000) });
      if (!result || !validate(result)) throw new Error("回执与本次操作不符");
    } catch (reason) {
      const failure = reason instanceof RequestError ? reason : undefined;
      const status = failure?.status || 0;
      const details = failure?.details as { blocked?: BlockedMachine[]; definitionChanged?: boolean; kind?: string } | undefined;
      const unknown = status < 400 || status >= 500 || status === 408;
      setPending(unknown ? body : "");
      setError({
        message: unknown ? "尚未收到完整回执。请重试原请求，核实提交结果。" : failure?.message || "提交失败",
        blocked: details?.blocked,
        definitionChanged: details?.definitionChanged,
        conflict: !unknown && (details?.definitionChanged || (status === 409 && details?.kind !== "duplicate_entry")),
      });
      return;
    } finally {
      writing.current = false;
      setBusy(false);
    }
    setPending("");
    setReceipt(result);
    inventoryChanged();
    return result;
  }
  return { error, busy, receipt, locked: busy || !!pending, submit, clear: () => setError(undefined) };
}

export function WriteError({ error, retry, label = "重新预检" }: { error?: Failure; retry: () => void; label?: string }) {
  if (!error) return null;
  return <div className="inventory-failure stock-warning" role="alert">
    {error.message}
    {error.blocked?.map(row => <p key={row.id}>{row.sn || row.id} · {row.reason}</p>)}
    {error.conflict && <button className="desk-secondary" onClick={retry}>{label}</button>}
  </div>;
}

export function RequestState({ error, retry, message = "正在读取…" }: { error?: string; retry: () => void; message?: string }) {
  return error ? <div className="inventory-failure stock-warning" role="alert">{error}
    <button className="desk-secondary" onClick={retry}>重新读取</button>
  </div> : <p className="desk-note" role="status">{message}</p>;
}

export function Submit({ write, label, confirm, disabled }: {
  write: { error?: Failure; busy: boolean; locked: boolean }; label: string; confirm: () => void; disabled?: boolean;
}) {
  return <button className="button button-primary work-action" disabled={disabled || write.busy || write.error?.conflict} onClick={confirm}>
    {write.busy ? "正在提交…" : write.locked ? "重试原请求" : label}
  </button>;
}
