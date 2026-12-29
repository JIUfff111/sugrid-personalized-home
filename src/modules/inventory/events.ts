import type { SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { movementLabel } from "./movement-label";

export { movementLabel };

type Movement = {
  id: string; event: string; time: string; actor: string;
  origin: string | null; target: string | null; warehouse: string | null;
};

// SQLite timestamps are UTC. Backfilled dates without an offset keep their
// recorded wall time. SQLite accepts +08:00 but needs +0800 expanded first.
export const timelineMovements = `(
  SELECT rowid AS sequence, *, CASE
    WHEN length(createdAt) <= 10 THEN createdAt
    WHEN createdAt GLOB '*[+-][0-9][0-9][0-9][0-9]' THEN
      COALESCE(datetime(substr(createdAt, 1, length(createdAt)-2) || ':' || substr(createdAt, -2), '+8 hours'), createdAt)
    WHEN (id GLOB 'historical_*' OR id GLOB 'opening_*') AND createdAt NOT GLOB '*[Zz]'
      AND createdAt NOT GLOB '*[+-]??:??' THEN createdAt
    ELSE COALESCE(datetime(createdAt, '+8 hours'), createdAt)
  END AS eventTime FROM inventory_movements
)`;

// Mixed ISO and SQLite text cannot be compared directly. Within a displayed
// second use insertion order, including sales written without milliseconds.
export const timelineOrder = "datetime(m.eventTime) DESC, m.sequence DESC";

export const managerMovementScope = `EXISTS (
  SELECT 1 FROM user_warehouses a JOIN warehouses w ON w.id = a.warehouseId
  WHERE a.userId = ? AND w.status = 'active' AND w.id IN (m.warehouseId, m.fromWarehouseId, m.toWarehouseId)
)`;

// The caller has already resolved the machine in the current inventory scope.
// A manager additionally needs a warehouse link to each historical movement.
export function deviceEvents(user: SessionUser, inventoryId: string) {
  const manager = user.role === "warehouse_manager";
  const movements = db.prepare<string[], Movement>(`
    SELECT m.id, m.movementType AS event, m.eventTime AS time,
      COALESCE(NULLIF(u.realName, ''), u.username, '') AS actor,
      origin.name AS origin, target.name AS target, warehouse.name AS warehouse
    FROM ${timelineMovements} m
    LEFT JOIN warehouses origin ON origin.id = m.fromWarehouseId
    LEFT JOIN warehouses target ON target.id = m.toWarehouseId
    LEFT JOIN warehouses warehouse ON warehouse.id = m.warehouseId
    LEFT JOIN users u ON u.id = m.actorId
    WHERE m.inventoryId = ? ${manager ? `AND ${managerMovementScope}` : ""}
    ORDER BY ${timelineOrder} LIMIT 50
  `).all(...(manager ? [inventoryId, user.id] : [inventoryId]));
  return movements.map(({ id, time, origin, target, warehouse, actor, event }) => {
    const location = [origin, target].filter(Boolean).join(" → ") || warehouse || "";
    return { id, time, action: movementLabel(event), location, actor };
  });
}
