export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly details?: unknown) {
    super(message);
  }
}

export async function requestData<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, cache: "no-store" });
  } catch {
    throw new RequestError(0, "网络连接中断，请重试");
  }
  if (response.status === 401 && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event("auth-session-invalid"));
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) throw new RequestError(response.status, body?.error?.message || "服务暂时不可用，请重试", body?.error?.details);
  return body.data as T;
}

export function postData<T>(path: string, fields: Record<string, string> = {}) {
  return requestData<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) });
}
