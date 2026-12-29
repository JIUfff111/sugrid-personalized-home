import { createHash } from "node:crypto";
import type { Login } from "@/lib/auth";
import db, { getDatabase } from "@/lib/db";
import { OperationError } from "@/lib/operation";
import { conflict, invalid, object, text, type Data } from "@/lib/trade";
import { rentalLedger } from "@/modules/rentals/ledger";
import { audit, checkFields, systemUser } from "./access";
import { checkDatabase, protectedWrite, type Backup } from "./backup";
import { record, revision } from "./read";
import type { Resource, Row } from "./resources";
import { importSource, type ImportSource } from "./source";
import { checked, checkManager, saveRecord } from "./write";

export type RowProblem = { index: number; message: string };
export type Report = {
  resource: string; total: number; inserted: number; updated: number; skipped: number; valid: number;
  conflicts: number; conflictDetails: RowProblem[]; errors: RowProblem[]; warnings: string[];
};
export type Review = {
  reports: Report[]; inserted: number; updated: number; skipped: number; errors: number;
  canApply: boolean; reviewId: string; fileSha256: string;
};
export type ImportReceipt = { inserted: number; updated: number; skipped: number; backup: Backup; fileSha256: string };

function duplicateIds(rows: unknown[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const input of rows) {
    const id = object(input) && text(input.id);
    if (!id) continue;
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  return repeated;
}

function skip(report: Report, index: number, message: string, conflict = true) {
  report.skipped++;
  if (conflict) report.conflicts++;
  report.conflictDetails.push({ index, message });
}

function validateLinkedRecord(resource: Resource, row: Row) {
  if (resource.key === "users") checkManager(text(row.id));
  if (resource.key === "user_warehouses") checkManager(text(row.userId));
  if (resource.key === "inventory" && !row.deleted) {
    if (row.currentStatusRecordId && !db.prepare(`SELECT 1 FROM inventory_status_records
      WHERE id=? AND inventoryId=? AND closedAt IS NULL`).get(row.currentStatusRecordId, row.id)) invalid("当前自定义状态记录不匹配");
    if (row.rentalRecordId && !db.prepare("SELECT 1 FROM rental_records WHERE id=? AND inventoryId=?").get(row.rentalRecordId, row.id)) {
      invalid("租赁记录与库存设备不匹配");
    }
  }
}

function applyRows(source: ImportSource, actor: string): Review {
  const reports: Report[] = [];
  const stamp = createHash("sha256").update(JSON.stringify([actor, source.key, source.mode, source.fileName, source.fileSha256]));
  const verify: { report: Report; index: number; check: () => void }[] = [];
  const settlements = new Map<string, { report: Report; index: number }>();
  const orders = new Map<string, { report: Report; index: number }>();
  for (const { resource, rows } of source.groups) {
    const report: Report = { resource: resource.key, total: rows.length, inserted: 0, updated: 0, skipped: 0, valid: 0,
      conflicts: 0, conflictDetails: [], errors: [], warnings: [] };
    reports.push(report);
    if (!resource.importable) {
      report.skipped = rows.length;
      report.warnings.push("系统历史由实际操作生成，本组仅供核对");
      continue;
    }
    const repeated = duplicateIds(rows);
    const entries = rows.map((value, index) => ({ value, index }));
    if (resource.key === "rental_settlement_entries") {
      const reversal = (value: unknown) => Number(object(value) && value.kind === "reversal");
      entries.sort((a, b) => reversal(a.value) - reversal(b.value));
    }
    for (const { value, index } of entries) {
      try {
        if (!object(value)) invalid("请提供一条有效记录");
        checkFields(value, resource.fields);
        const id = text(value.id);
        if (repeated.has(id)) invalid(`文件内记录 ID 重复，${id.slice(0, 100)}`);
        const before = id ? record(resource, id) : undefined;
        if (before) stamp.update(JSON.stringify([resource.key, index, revision(before)]));
        if (before && source.mode === "insert") {
          skip(report, index, "该 ID 已存在");
          continue;
        }
        if (before && !resource.writable.length) {
          skip(report, index, "已存在的历史记录仅供查询", false);
          continue;
        }
        const warnings: string[] = [];
        const write = db.transaction(() => checked(() => saveRecord(resource, value, before, actor, true, warnings)));
        const saved = write();
        report.warnings.push(...warnings.map(note => `第 ${index + 1} 行，${note}`));
        if (!saved) {
          skip(report, index, "可编辑字段没有变化", false);
          continue;
        }
        if (before) report.updated++;
        else report.inserted++;
        if (resource.key === "rental_settlement_entries") settlements.set(text(value.rentalOrderId), { report, index });
        if (!before && resource.key === "purchase_orders" && !value.deleted) orders.set(saved, { report, index });
        if (!before && resource.key === "purchase_items" && !value.deleted) orders.set(text(value.purchaseOrderId), { report, index });
        if (["users", "user_warehouses", "inventory"].includes(resource.key)) {
          verify.push({ report, index, check: () => validateLinkedRecord(resource, record(resource, saved)!) });
          if (before && resource.key === "user_warehouses") verify.push({ report, index, check: () => checkManager(text(before.userId)) });
        }
      } catch (error) {
        if (!(error instanceof OperationError)) throw error;
        if (error.code === "DUPLICATE_ENTRY" && source.mode === "insert") skip(report, index, error.message);
        else report.errors.push({ index, message: error.message });
      }
    }
  }
  // The last records of the package may satisfy a parent row (e.g. a newly
  // enabled warehouse manager). Defer those checks until every group is read.
  for (const { report, index, check } of verify) {
    try { check(); } catch (error) {
      if (!(error instanceof OperationError)) throw error;
      if (!report.errors.some(item => item.index === index)) report.errors.push({ index, message: error.message });
    }
  }
  if (orders.size) {
    const totals = db.prepare(`SELECT p.totalQuantity, p.totalAmount, COUNT(i.id) AS quantity, SUM(i.purchasePrice) AS amount
      FROM purchase_orders p LEFT JOIN purchase_items i ON p.id=i.purchaseOrderId AND i.deleted=0
      WHERE p.id=? AND p.deleted=0 GROUP BY p.id HAVING COUNT(i.id)=0 OR quantity<>p.totalQuantity
        OR ROUND(amount*100)<>ROUND(p.totalAmount*100)`);
    for (const [id, { report, index }] of orders) {
      if (totals.get(id)) report.errors.push({ index, message: "采购单与明细的台数或金额不一致，请一起核对导入" });
    }
  }
  if (settlements.size) {
    const balances = db.prepare(`WITH ${rentalLedger(true)} SELECT 1 FROM ledger
      WHERE dueCents>=0 AND paidCents>=0 AND remainingCents>=0`);
    for (const [orderId, { report, index }] of settlements) {
      if (!balances.get({ orderId, legacyId: null })) report.errors.push({ index, message: "租单缺少设备或结算后出现负余额" });
    }
  }
  let inserted = 0, updated = 0, skipped = 0, errors = 0;
  for (const report of reports) {
    report.valid = report.inserted + report.updated;
    inserted += report.inserted;
    updated += report.updated;
    skipped += report.skipped;
    errors += report.errors.length;
  }
  const reviewId = stamp.update(JSON.stringify(reports)).digest("hex");
  return { reports, inserted, updated, skipped, errors, canApply: errors === 0 && inserted + updated > 0, reviewId, fileSha256: source.fileSha256 };
}

// Preview exercises the same constraints and triggers as commit. Nothing from
// it, including grant changes, sequence numbers and side effects, persists.
function dryRun(source: ImportSource, actor: string) {
  const connection = getDatabase();
  return connection.transaction(() => {
    connection.exec("SAVEPOINT data_preview");
    try { return applyRows(source, actor); }
    finally { connection.exec("ROLLBACK TO data_preview; RELEASE data_preview"); }
  }).immediate();
}

export function previewImport(login: Login, body: Data) {
  const actor = systemUser(login);
  return dryRun(importSource(body), actor.id);
}

export function commitImport(login: Login, body: Data) {
  systemUser(login);
  const source = importSource(body);
  const reviewId = text(body.reviewId);
  if (!reviewId) invalid("请先预览并核对导入内容");
  function confirm(result: Review) {
    if (result.reviewId !== reviewId) conflict("文件或关联记录已变化，请重新预览", { kind: "stale_preview", reports: result.reports });
    if (!result.canApply) invalid(result.errors ? "导入校验有错误，请先修正" : "没有待写入的记录", { reports: result.reports });
  }
  const { key, mode, fileName, fileSha256 } = source;
  return protectedWrite(login, "import", { operationId: body.operationId, key, mode, fileName, fileSha256, reviewId },
    () => confirm(dryRun(source, login.userId)), backup => {
      const result = applyRows(source, login.userId);
      confirm(result);
      checkDatabase(getDatabase());
      const { inserted, updated, skipped } = result;
      audit({ actorId: login.userId, action: "import", resource: key, count: inserted + updated, fileName, fileSha256,
        summary: { mode, inserted, updated, skipped, backup: backup.fileName, resources: result.reports.map(report => report.resource) } });
      return { inserted, updated, skipped, backup, fileSha256 } satisfies ImportReceipt;
    });
}
