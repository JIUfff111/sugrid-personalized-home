import { AuthError } from "@/lib/auth";
import db from "@/lib/db";
import { OperationError, runOperation } from "@/lib/operation";

export type Data = Record<string, unknown>;

export function object(value: unknown): value is Data {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parse(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

export function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function invalid(message: string, details?: unknown): never {
  throw new OperationError(message, 400, "VALIDATION_ERROR", details);
}

export function conflict(message: string, details?: unknown): never {
  throw new OperationError(message, 409, "CONFLICT", details);
}

export function missing(message: string): never {
  throw new OperationError(message, 404, "NOT_FOUND");
}

export function mutate<T>(actorId: string, action: string, payload: unknown, execute: (input: Data) => T) {
  if (!object(payload)) invalid("请求内容无效");
  return runOperation({ actorId, action, operationId: payload.operationId, payload, authorize() {
    const active = db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'admin' AND status = 'active'").get(actorId);
    if (!active) throw new AuthError("FORBIDDEN", "当前账号无权办理此业务");
  } }, () => execute(payload));
}

export function inputText(value: unknown, label: string, limit = 1000) {
  if (value != null && typeof value !== "string") invalid(`${label}须为文本`);
  const result = text(value);
  if (result.length > limit) invalid(`${label}不能超过 ${limit} 个字符`);
  return result;
}

export function date(value: string, label = "销售日期") {
  const parsed = new Date(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== value) {
    invalid(`请输入有效的${label}`);
  }
  return value;
}

export function displayTime(raw: string | null, historical = false) {
  if (!raw || raw.length <= 10) return raw ?? "";
  const zoned = /(Z|[+-]\d\d:?\d\d)$/i.test(raw);
  if (historical && !zoned) return raw;
  const stamp = Date.parse(raw.replace(" ", "T") + (zoned ? "" : "Z"));
  if (!Number.isFinite(stamp)) return raw;
  return new Date(stamp + 8 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}

export function timestamp() {
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

export function pageOf(total: number, params: URLSearchParams, fallback = 20) {
  const number = (value: string | null, otherwise: number) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : otherwise;
  const pageSize = Math.min(100, number(params.get("pageSize") || params.get("limit"), fallback));
  const totalPages = Math.ceil(total / pageSize);
  const page = Math.min(number(params.get("page"), 1), Math.max(1, totalPages));
  return { page, pageSize, total, totalPages };
}

export function describe(source: Data) {
  const brand = text(source.brand);
  const model = text(source.model);
  const year = String(source.year || "");
  const name = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  const product = year && !name.includes(year) ? `${name} ${year}`.trim() : name;
  const config = [source.cpu, source.ram, source.storage, source.gpu, source.screen, source.color,
    source.touchScreen === 1 || source.touchScreen === true ? "触屏" : ""].filter(Boolean).join(" / ");
  return { product: product || "历史机型未记录", config: config || "配置未记录" };
}

// Historic costs may have sub-cent precision. Avoid float noise for ordinary
// currency without rounding away the original values on a migrated sale.
export function sum(a: number, b: number) {
  const left = Math.round(a * 100);
  const right = Math.round(b * 100);
  return left / 100 === a && right / 100 === b ? (left + right) / 100 : a + b;
}
