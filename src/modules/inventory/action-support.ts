import { createHash } from "node:crypto";
import { errorResponse, successResponse } from "@/lib/api-helpers";
import { assertInventoryView, AuthError, authErrorResponse, requireUser, type SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { OperationError, runOperation } from "@/lib/operation";
import { publicUser } from "@/modules/auth/accounts";
import type { BlockedMachine } from "./action-types";

export type Payload = Record<string, unknown>;
type Permission = "view" | "edit" | "asset" | "admin" | "transfer";

export function invalid(message: string, field?: string): never {
  throw new OperationError(message, 400, "VALIDATION_ERROR", field ? { field } : undefined);
}

export function conflict(message: string, blocked: BlockedMachine[] = [], definitionChanged = false): never {
  throw new OperationError(message, 409, "REVISION_CONFLICT", { kind: "revision_conflict", blocked, definitionChanged });
}

export function duplicate(message: string, field: string): never {
  throw new OperationError(message, 409, "DUPLICATE_ENTRY", { kind: "duplicate_entry", field });
}

export function notFound(message: string): never {
  throw new OperationError(message, 404, "NOT_FOUND");
}

export function object(value: unknown): value is Payload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function keyed(value: unknown, key: string) {
  return object(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

export function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function note(value: unknown, label: string) {
  const result = text(value);
  if (value != null && typeof value !== "string" || result.length > 500) invalid(`${label}须为 500 字以内的文本`);
  return result;
}

export function machineIds(value: unknown, limit: number) {
  if (!Array.isArray(value) || !value.length || value.length > limit) invalid(`请选择 1 至 ${limit} 台设备`, "inventoryIds");
  const ids = value.map(text);
  if (ids.includes("") || new Set(ids).size !== ids.length) invalid("设备列表含空值或重复设备", "inventoryIds");
  return ids;
}

export function revisionOf(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function checkAccess(user: SessionUser, permission: Permission) {
  assertInventoryView(user);
  if (permission === "view") return;
  if (user.role === "viewer" || ((permission === "admin" || permission === "asset") && user.role !== "admin")) {
    throw new AuthError("FORBIDDEN", "当前账号没有这项操作权限");
  }
  if ((permission === "edit" || permission === "asset") && !user.isSystemAccount && !user.canEditInventory) {
    throw new AuthError("FORBIDDEN", "当前账号没有库存编辑权限");
  }
}

// The permission check is intentionally repeated inside the writer lock, including receipt replays.
export function commit<T>(user: SessionUser, permission: Permission, action: string, body: Payload,
  execute: () => T, checkScope?: (current: SessionUser) => void) {
  return runOperation({
    operationId: body.operationId, actorId: user.id, action, payload: body,
    authorize() {
      const current = publicUser(user.id);
      if (!current || current.status !== "active" || current.role !== user.role) throw new AuthError("FORBIDDEN", "账号授权已变化，请重新核对");
      checkAccess(current, permission);
      checkScope?.(current);
    },
  }, execute);
}

const headers = { "Cache-Control": "no-store" };

export async function actionRequest(request: Request, permission: Permission,
  handler: (user: SessionUser, body: Payload, params: URLSearchParams) => unknown, created = false) {
  try {
    const user = await requireUser();
    checkAccess(user, permission);
    const params = new URL(request.url).searchParams;
    const read = request.method === "GET";
    const body: unknown = read ? {} : await request.json().catch(() => null);
    if (!object(body)) invalid("请求数据格式无效");
    const data = read ? db.transaction(() => handler(user, body, params))() : handler(user, body, params);
    const status = created && body.action !== "preview" ? 201 : 200;
    return Response.json(successResponse(data), { headers, status });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    if (error instanceof OperationError) {
      return Response.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
    }
    console.error("库存操作失败", error instanceof Error ? error.name : "UnknownError");
    return Response.json(errorResponse("DATABASE_ERROR", "库存操作失败，请重试"), { status: 500, headers });
  }
}
