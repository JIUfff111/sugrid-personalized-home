import { downloadFile, requestData, RequestError } from "@/lib/workspace-api";
import type { Book, Snapshot } from "@/modules/workbooks/model";

export function bookPath(id: string) {
  return "/api/workbooks/" + encodeURIComponent(id);
}

export function writeBook<T>(path: string, body: object, method = "POST", keepalive = false) {
  const data = body instanceof FormData;
  return requestData<T>(path, {
    method, keepalive, headers: data ? undefined : { "Content-Type": "application/json" },
    body: data ? body : JSON.stringify(body), signal: AbortSignal.timeout(keepalive ? 10_000 : 45_000),
  });
}

export function uncertain(reason: unknown) {
  return reason instanceof RequestError && (reason.status === 0 || reason.status === 408 || reason.status >= 500);
}

export function explain(reason: unknown) {
  return reason instanceof Error ? reason.message : "操作失败，请重试";
}

export function downloadBook(book: Book, source: "original" | "export" | number | Snapshot) {
  const original = source === "original";
  const snapshot = typeof source === "object";
  const version = typeof source === "number" ? "?version=" + source : "";
  const path = bookPath(book.id) + (original ? "/original" : "/export" + version);
  const suffix = snapshot ? "-未保存副本" : typeof source === "number" ? "-V" + source : "";
  const filename = original && book.originalFileName ? book.originalFileName : book.name + suffix + ".xlsx";
  return downloadFile(path, filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    snapshot ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ snapshot: source }) } : {});
}
