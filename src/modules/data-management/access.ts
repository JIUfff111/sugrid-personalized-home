import { createHash, randomUUID } from "node:crypto";
import { AuthError, loginUser, type Login } from "@/lib/auth";
import db from "@/lib/db";
import { invalid, object, type Data } from "@/lib/trade";
import type { Row } from "./resources";

export function systemUser(login: Login) {
  const user = loginUser(login, "admin");
  if (!user.isSystemAccount) throw new AuthError("FORBIDDEN", "系统数据管理仅限内置系统管理员");
  return user;
}

export function digest(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const privateKeys = /(?:password|passwd|secret|token|cookie|authorization|privatekey|apikey|sessionid|sessionkey|recoverycode|^__proto__$|^constructor$|^prototype$)/i;

// Older snapshots and audit notes can contain stringified objects several
// levels deep. Inspect those boundaries as well as the outer SQL projection.
function safeValue(value: unknown, reject: boolean, depth = 0): unknown {
  if (depth > 32) {
    if (reject) invalid("记录嵌套过深");
    return null;
  }
  if (typeof value === "string" && /^\s*[{[]/.test(value)) {
    let decoded: unknown;
    try { decoded = JSON.parse(value); } catch { return value; }
    const safe = safeValue(decoded, reject, depth + 1);
    return JSON.stringify(decoded) === JSON.stringify(safe) ? value : JSON.stringify(safe);
  }
  if (Array.isArray(value)) return value.map(item => safeValue(item, reject, depth + 1));
  if (!object(value)) return value;
  const result: Data = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__" || privateKeys.test(key.replace(/[-_\s]/g, ""))) {
      if (reject) invalid(`字段 ${key} 不允许导入`);
      continue;
    }
    result[key] = safeValue(item, reject, depth + 1);
  }
  return result;
}

export function publicRow(row: Row) {
  return safeValue(row, false) as Row;
}

export function checkFields(input: Data, allowed: string[]) {
  const bad = Object.keys(input).filter(key => !allowed.includes(key));
  if (bad.length) invalid(`不允许的字段 ${bad.slice(0, 5).join("、")}`);
  safeValue(input, true);
}

type Audit = {
  actorId: string; action: string; resource: string; recordId?: string;
  count: number; fileName?: string; fileSha256?: string; summary?: Data;
};

export function audit({ actorId, action, resource, recordId, count, fileName, fileSha256, summary }: Audit) {
  db.prepare(`INSERT INTO data_management_audit(id,actorId,action,resource,recordId,recordCount,fileName,fileSha256,summary,createdAt)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(), actorId, action, resource, recordId ?? null, count,
      fileName ?? null, fileSha256 ?? null, JSON.stringify(summary ?? {}), new Date().toISOString());
}
