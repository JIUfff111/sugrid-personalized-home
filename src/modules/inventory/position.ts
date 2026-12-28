import type Database from "better-sqlite3";

export const destinations = {
  current_stock: "在库", renting: "出租中", sold: "已售", external: "外部保管", in_transit: "调拨在途",
  after_sale: "售后暂存", returning: "退供中", returned: "已退供", unverified: "待核实",
};

export type Destination = keyof typeof destinations;

// Migration 32 supplied a default location for historical records. Only an
// explicit snapshot or the transition that created the record confirms it.
export const warehouseProof = `(
  CASE WHEN json_valid(loc.definitionSnapshot) THEN json_extract(loc.definitionSnapshot, '$.locationConfirmed') END = 1
  OR EXISTS (
    SELECT 1 FROM inventory_movements event
    WHERE event.inventoryId = loc.inventoryId AND event.referenceId = loc.id
      AND event.movementType = 'custom_status_transition'
      AND CASE WHEN json_valid(event.snapshot) THEN
        json_extract(event.snapshot, '$.nextStatus.id') = loc.id AND json_extract(event.snapshot, '$.nextStatus.locationType') = 'warehouse'
      END
  )
)`;

// Collapse open business records before joining. Two inconsistent claims on
// one machine must count once, in the unverified group.
export const positions = `
  transfers_open AS (
    SELECT ti.inventoryId, COUNT(*) AS claims, MAX(t.sourceWarehouseId) AS origin,
      MAX(t.transferNo) AS transferNo, MAX(t.status = 'in_transit') AS shipped
    FROM transfer_items ti JOIN transfers t ON t.id = ti.transferId
    WHERE t.status IN ('pending', 'approved', 'in_transit') GROUP BY ti.inventoryId
  ),
  renting AS (
    SELECT inventoryId, COUNT(*) AS claims, MAX(id) AS rentalId, MAX(rentalEndDate) AS dueDate
    FROM rental_records WHERE deleted = 0 AND status = 'renting' GROUP BY inventoryId
  ),
  stored AS (
    SELECT s.inventoryId, MAX(a.status IN ('received','processing') OR
      (a.status = 'resolved' AND a.resolutionType = 'exchange')) AS confirmed
    FROM after_sale_stock s JOIN after_sale_records a ON a.id = s.afterSaleId AND a.inventoryId = s.inventoryId
    WHERE s.stockStatus = 'stored' AND a.deleted = 0 GROUP BY s.inventoryId
  ),
  positions AS (
    SELECT i.*, t.transferNo, r.dueDate, loc.definitionId,
      CASE
        WHEN t.claims > 1 OR (t.claims = 1 AND (t.origin IS NOT i.warehouseId OR i.status NOT IN ('in_stock', 'custom')))
          OR r.claims > 1 OR (r.claims = 1 AND (r.rentalId IS NOT i.rentalRecordId OR i.status <> 'renting'))
          OR (s.inventoryId IS NOT NULL AND i.status <> 'after_sale') THEN 'unverified'
        WHEN t.shipped = 1 THEN 'in_transit'
        WHEN i.status = 'in_stock' AND i.currentStatusRecordId IS NULL AND i.warehouseId IS NOT NULL THEN 'current_stock'
        WHEN i.status = 'custom' AND loc.warehouseId = i.warehouseId THEN CASE
          WHEN loc.locationType = 'external' THEN 'external'
          WHEN loc.locationType = 'warehouse' AND ${warehouseProof} THEN 'current_stock'
          ELSE 'unverified' END
        WHEN i.status = 'renting' AND r.claims = 1 THEN 'renting'
        WHEN i.status = 'after_sale' AND (s.confirmed = 1 OR EXISTS (
          SELECT 1 FROM after_sale_records pending
          WHERE pending.inventoryId = i.id AND pending.deleted = 0 AND pending.status = 'created'
        )) THEN 'after_sale'
        WHEN i.status IN ('sold','returning','returned') THEN i.status
        ELSE 'unverified'
      END AS place
    FROM inventory i
    LEFT JOIN transfers_open t ON t.inventoryId = i.id
    LEFT JOIN renting r ON r.inventoryId = i.id
    LEFT JOIN stored s ON s.inventoryId = i.id
    LEFT JOIN inventory_status_records loc ON loc.id = i.currentStatusRecordId AND loc.inventoryId = i.id AND loc.closedAt IS NULL
    WHERE i.deleted = 0
  )`;

type WarehouseTotal = { warehouseId: string; count: number; costCents: number };

export function stockByWarehouse(db: Pick<Database.Database, "prepare">) {
  return db.prepare<[], WarehouseTotal>(`
    WITH ${positions}
    SELECT warehouseId, COUNT(*) AS count, SUM(CAST(ROUND(purchasePrice * 100) AS INTEGER)) AS costCents
    FROM positions WHERE place = 'current_stock' GROUP BY warehouseId
  `).all();
}
