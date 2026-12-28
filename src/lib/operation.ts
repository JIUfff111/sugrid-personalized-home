import { createHash } from "node:crypto";
import db from "@/lib/db";

type Operation = {
  operationId: unknown;
  actorId: string;
  action: string;
  payload: unknown;
  authorize: () => void;
};

type StoredReceipt = { actorId: string; action: string; requestHash: string; result: string };

export class OperationError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly details?: unknown) {
    super(message);
  }
}

// Object key order is immaterial. Array order identifies individual lines of a document.
function digest(payload: unknown) {
  const json = JSON.stringify(payload, (_, value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return createHash("sha256").update(json).digest("hex");
}

export function runOperation<T>(operation: Operation, execute: () => T): T {
  const { actorId, action, payload, authorize } = operation;
  const id = typeof operation.operationId === "string" ? operation.operationId.trim() : "";
  if (!id || id.length > 160) throw new OperationError("请提供有效的操作标识", 400, "VALIDATION_ERROR");
  const requestHash = digest(payload);
  return db.transaction(() => {
    // Check permissions on every attempt. Only a new request should check mutable
    // document state, since the original commit may already have advanced it.
    authorize();
    const prior = db.prepare<[string], StoredReceipt>(
      "SELECT actorId, action, requestHash, result FROM operation_receipts WHERE operationId = ?",
    ).get(id);
    if (prior) {
      if (prior.actorId !== actorId || prior.action !== action || prior.requestHash !== requestHash) {
        throw new OperationError("此操作标识已用于其他请求，请重新核对", 409, "OPERATION_CONFLICT", { kind: "operation_conflict" });
      }
      return JSON.parse(prior.result) as T;
    }
    const result = execute();
    if (result instanceof Promise) throw new TypeError("数据库事务必须同步完成");
    db.prepare(`INSERT INTO operation_receipts(operationId, actorId, action, requestHash, result)
      VALUES (?, ?, ?, ?, ?)`).run(id, actorId, action, requestHash, JSON.stringify(result));
    return result;
  }).immediate();
}
