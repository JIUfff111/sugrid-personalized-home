import { useRef, useState } from "react";
import { requestData, RequestError } from "@/lib/workspace-api";

type Pending = { url: string; method: string; body?: string };

// A dropped response can follow a successful commit. Retry the identical request,
// including its operation ID, before accepting any changes to the submission.
export function useOperation<T>() {
  const lock = useRef(false);
  const [pending, setPending] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<unknown>();

  async function submit(path: string, method: "POST" | "PATCH" | "DELETE", fields: object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setDetails(undefined);
    const operationId = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
    const request = pending ?? (method === "DELETE"
      ? { url: `${path}?${new URLSearchParams({ ...fields, operationId })}`, method }
      : { url: path, method, body: JSON.stringify({ ...fields, operationId }) });
    try {
      const result = await requestData<T>(request.url, {
        method: request.method, headers: { "Content-Type": "application/json" }, body: request.body,
        signal: AbortSignal.timeout(30_000),
      });
      if (!result || typeof result !== "object" || !("id" in result) || !result.id) throw new Error("回执不完整");
      setPending(undefined);
      return result;
    } catch (reason) {
      const rejected = reason instanceof RequestError && reason.status >= 400 && reason.status < 500 && reason.status !== 408;
      setPending(rejected ? undefined : request);
      setDetails(rejected ? reason.details : undefined);
      setError(rejected ? reason.message : "尚未收到处理结果，请重试原请求核对回执。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return { submit, busy, error, details, clearError: () => setError(""), retrying: !!pending, locked: busy || !!pending };
}
