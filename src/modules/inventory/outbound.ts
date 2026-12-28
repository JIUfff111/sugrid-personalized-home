import { randomUUID } from "node:crypto";
import db from "@/lib/db";
import { conflict } from "@/lib/trade";
import type { Stock } from "./candidates";

type Outbound = {
  actor: string; now: string; note: string; referenceType: "sales_record" | "after_sale" | "rental";
  referenceId: string; next: "sold" | "renting";
};

export function closeRegistration(row: Stock, event: Outbound) {
  if (!row.currentStatusRecordId) return;
  const original = db.prepare(`SELECT * FROM inventory_status_records WHERE id=? AND inventoryId=? AND closedAt IS NULL`)
    .get(row.currentStatusRecordId, row.id);
  if (!original) conflict(`${row.sn} 的状态登记已变化`);
  const { actor, now, note, referenceType, referenceId, next } = event;
  const updated = db.prepare(`UPDATE inventory_status_records SET closedAt=?,closedBy=?,resultNote=?,
    closingReferenceType=?,closingReferenceId=? WHERE id=? AND inventoryId=? AND closedAt IS NULL`)
    .run(now, actor, note, referenceType, referenceId, row.currentStatusRecordId, row.id);
  if (updated.changes !== 1) conflict(`${row.sn} 的状态登记已结束`);
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId,actorId,
    note,statusFrom,statusTo,snapshot,createdAt) VALUES(?,?,?,'custom_status_end',?,?,?,?,'custom',?,?,?)`)
    .run(`movement_${randomUUID()}`, row.id, row.warehouseId, referenceType, referenceId, actor, note, next,
      JSON.stringify({ sn: row.sn, warehouseId: row.warehouseId, status: next, statusRecord: original }), now);
}
