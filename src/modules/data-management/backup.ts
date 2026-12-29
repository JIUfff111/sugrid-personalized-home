import { randomUUID } from "node:crypto";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import type { Login } from "@/lib/auth";
import { getDatabase } from "@/lib/db";
import { OperationError, runOperation } from "@/lib/operation";
import { conflict, invalid, text, type Data } from "@/lib/trade";
import { systemUser } from "./access";

export type Backup = { fileName: string; size: number; schemaVersion: number };

export function checkDatabase(connection: Database.Database) {
  const foreignKeys = connection.pragma("foreign_key_check") as unknown[];
  if (foreignKeys.length || connection.pragma("integrity_check", { simple: true }) !== "ok") {
    conflict("数据库完整性检查失败，操作已中止");
  }
}

async function backup(reason: string) {
  const connection = getDatabase();
  if (connection.memory) throw new OperationError("请在可备份的数据库上执行写入", 503, "BACKUP_UNAVAILABLE");
  const directory = path.join(path.dirname(connection.name), "backups", path.parse(connection.name).name);
  const fileName = `before-${reason}-${Date.now()}-${randomUUID()}.db`;
  const file = path.join(directory, fileName);
  const temporary = file + ".partial";
  try {
    await mkdir(directory, { recursive: true });
    // SQLite's online backup includes committed pages that are still in WAL.
    await connection.backup(temporary);
    const copy = new Database(temporary, { readonly: true, fileMustExist: true });
    const versionSql = "SELECT MAX(version) FROM schema_migrations";
    const schemaVersion = Number(connection.prepare(versionSql).pluck().get());
    try {
      checkDatabase(copy);
      if (copy.prepare(versionSql).pluck().get() !== schemaVersion) conflict("备份版本不一致");
    } finally { copy.close(); }
    const { size } = await stat(temporary);
    await rename(temporary, file);
    return { fileName, size, schemaVersion };
  } catch {
    await unlink(temporary).catch(() => undefined);
    throw new OperationError("备份或完整性核验失败，数据未写入。请检查备份目录与可用空间", 503, "BACKUP_FAILED");
  }
}

// Verify twice across the asynchronous backup. A retry with an existing
// receipt skips both the backup and any checks against already changed rows.
export async function protectedWrite<T>(login: Login, action: string, body: Data, preflight: () => void,
  apply: (copy: Backup) => T) {
  const actor = systemUser(login);
  const operationId = text(body.operationId);
  if (!operationId || operationId.length > 160) invalid("请提供有效的操作标识");
  const connection = getDatabase();
  const existing = connection.prepare("SELECT 1 FROM operation_receipts WHERE operationId=?").get(operationId);
  let copy: Backup | undefined;
  let version: number | undefined;
  let localChanges: unknown;
  if (!existing) {
    preflight();
    // data_version covers other connections. total_changes also detects a
    // request served on this connection while the online backup yielded.
    version = connection.pragma("data_version", { simple: true }) as number;
    localChanges = connection.prepare("SELECT total_changes()").pluck().get();
    copy = await backup(action);
  }
  // Reauthorizing below touches the session's lastSeenAt. Capture this count
  // immediately before the synchronous transaction starts.
  const changedHere = localChanges !== connection.prepare("SELECT total_changes()").pluck().get();
  return runOperation({ actorId: actor.id, action: "data." + action, operationId, payload: body,
    authorize: () => systemUser(login) }, () => {
    if (!copy) conflict("操作回执已变化，请重新核对");
    if (changedHere || version !== connection.pragma("data_version", { simple: true })) {
      conflict("备份期间数据库发生变化，请重新核对后提交", { kind: "stale_backup" });
    }
    return apply(copy);
  });
}
