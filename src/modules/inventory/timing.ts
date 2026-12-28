import db from "@/lib/db";
import { warehouseProof } from "./position";

type Entry = { inventoryId: string; event: string; date: string | null };

// Follow movement order, not calendar order. The operator can post a rental
// return today with an earlier physical receipt date.
export function recentEntries(ids: string[]) {
  const entries = new Map<string, Entry>();
  if (!ids.length) return entries;
  const rows = db.prepare<string[], Entry>(`
    WITH events AS (
      SELECT m.rowid AS seq, m.id, m.inventoryId, m.movementType AS event, m.referenceId, m.referenceType,
        date(m.createdAt, '+8 hours') AS day,
        CASE WHEN json_valid(m.snapshot) THEN COALESCE(json_extract(m.snapshot, '$.previousStatus.id'),
          json_extract(m.snapshot, '$.statusRecord.id')) END AS previousId,
        CASE WHEN json_valid(m.snapshot) THEN COALESCE(json_extract(m.snapshot, '$.previousStatus.locationType'),
          json_extract(m.snapshot, '$.statusRecord.locationType')) END AS previousLocation,
        CASE WHEN json_valid(m.snapshot) THEN json_extract(m.snapshot, '$.nextStatus.locationType') END AS nextLocation
      FROM inventory_movements m WHERE m.inventoryId IN (${ids.map(() => "?")})
    ),
    reversed AS (
      SELECT original.id AS oldId, correction.id AS correctionId, original.event AS originalEvent
      FROM events original JOIN events correction
        ON original.inventoryId = correction.inventoryId AND correction.seq > original.seq
        AND original.referenceId = correction.referenceId AND correction.referenceType = 'sales_record'
        AND original.referenceType = 'sales_record' AND original.referenceId <> ''
      WHERE original.event IN ('sale', 'sale_out', 'custom_status_end') AND correction.event = 'sale_cancel'
    ),
    changes AS (
      SELECT e.inventoryId, e.event, ROW_NUMBER() OVER (PARTITION BY e.inventoryId ORDER BY e.seq DESC) AS rank,
        CASE WHEN e.event = 'rental_return' THEN (
          SELECT r.returnDate FROM rental_records r WHERE r.inventoryId = e.inventoryId AND r.id = e.referenceId AND r.status = 'returned'
        ) WHEN e.event IN ('transfer_in', 'sales_return', 'after_sale_restock')
          OR (e.event IN ('custom_status_end', 'custom_status_transition') AND e.previousLocation = 'external') THEN e.day END AS date
      FROM events e
      WHERE (e.event IN ('rental_return','transfer_in','sales_return','after_sale_restock','sale','sale_out','sale_cancel',
        'supplier_return','supplier_return_out','rental_out','exchange_out','transfer_out','after_sale_receive')
        OR (e.event IN ('custom_status_start','custom_status_end','custom_status_transition') AND (
          (e.event = 'custom_status_transition' AND e.nextLocation IS NOT 'warehouse') OR NOT EXISTS (
            SELECT 1 FROM inventory_status_records loc WHERE loc.id = e.previousId AND loc.inventoryId = e.inventoryId
              AND loc.locationType = 'warehouse' AND ${warehouseProof}
          )))
      ) AND e.id NOT IN (SELECT oldId FROM reversed UNION ALL SELECT correctionId FROM reversed WHERE originalEvent IN ('sale', 'sale_out'))
        AND NOT EXISTS (SELECT 1 FROM events undo WHERE undo.inventoryId = e.inventoryId AND undo.event = 'custom_status_undo'
          AND undo.referenceType = 'inventory_status_undo' AND undo.referenceId = e.id)
    ) SELECT inventoryId, event, date FROM changes WHERE rank = 1
  `).all(...ids);
  for (const entry of rows) entries.set(entry.inventoryId, entry);
  return entries;
}

export function elapsed(today: string, day: string | null) {
  if (!day || day > today) return null;
  const time = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day) return null;
  return (Date.parse(today) - time) / 86400000;
}
