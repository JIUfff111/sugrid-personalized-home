export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message);
  }
}

async function workspaceRequest(path: string, options: RequestInit) {
  let response: Response;
  try {
    response = await fetch(path, { ...options, cache: "no-store" });
  } catch {
    throw new RequestError(0, "网络连接中断，请重试");
  }
  if (response.status === 401 && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event("auth-session-invalid"));
  return response;
}

export async function downloadCsv(path: string, filename: string, options: RequestInit = {}) {
  await downloadFile(path, filename, "text/csv", options);
}

export async function downloadFile(path: string, filename: string, mime: string, options: RequestInit = {}) {
  const response = await workspaceRequest(path, options);
  if (!response.ok || !response.headers.get("Content-Type")?.includes(mime)) {
    const result = await response.json().catch(() => null);
    throw new RequestError(response.status, result?.error?.message || "导出失败，请重试");
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  const warnings = response.headers.get("X-Export-Warnings");
  return warnings ? JSON.parse(decodeURIComponent(warnings)) as string[] : [];
}

export async function requestData<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await workspaceRequest(path, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new RequestError(response.status, body?.error?.message || "服务暂时不可用，请重试", body?.error?.details);
  return body.data as T;
}

export function postData<T>(path: string, fields: Record<string, string> = {}) {
  return requestData<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) });
}
