import { randomUUID } from "node:crypto";
import type { SessionUser } from "@/lib/auth";
import { warehouseScope } from "@/lib/auth";
import db from "@/lib/db";
import { inventoryBrand } from "@/modules/catalog/brand";
import { conflict, revisionOf } from "./action-support";
import type { BusinessCapabilities, StatusMachine } from "./action-types";
import { positions, type Destination } from "./position";

export type StatusRecord = {
  id: string; inventoryId: string; warehouseId: string; definitionId: string; name: string;
  locationType: "warehouse" | "external"; location: string; responsiblePerson: string;
  allowSales: number | null; allowRentals: number | null; allowTransfers: number | null;
  allowSupplierReturns: number | null; allowStockOperations: number;
};
type InventoryRow = {
  id: string; warehouseId: string; warehouseName: string; warehouseActive: number; sn: string;
  itemNumber: string | null; productType: string; brand: string; displayBrand: string; model: string; year: number | null;
  cpu: string; ram: string; storage: string; gpu: string | null; screen: string; color: string | null;
  touchScreen: number | null; purchasePrice: number; purchaseItemId: string; remark: string | null;
  status: string; place: Destination; currentStatusRecordId: string | null; transferNo: string | null;
  exchangeNo: string | null; activeTransferId: string | null; lastTransferId: string | null;
  latestEdit: string | null; rented: number; stored: number;
};
type Movement = {
  id: string; movementType: string; referenceType: string; referenceId: string;
  actorId: string; warehouseId: string; createdAt: string; snapshot: string | null;
};
export type Inspection = {
  row: InventoryRow;
  current?: StatusRecord;
  latest?: Movement;
  revision: string;
  flags: BusinessCapabilities;
};

export function inspect(user: SessionUser, ids: string[]) {
  const scope = warehouseScope(user, null, "i");
  const result = new Map<string, Inspection>();
  if (!ids.length) return result;
  const rows = db.prepare<string[], InventoryRow>(`
    WITH ${positions}
    SELECT i.*, ${inventoryBrand} AS displayBrand, COALESCE(NULLIF(w.name,''),w.warehouseName,w.code,'') AS warehouseName,
      w.status='active' AS warehouseActive, a.afterSaleNo AS exchangeNo,
      EXISTS (SELECT 1 FROM renting r WHERE r.inventoryId=i.id) AS rented,
      EXISTS (SELECT 1 FROM stored s WHERE s.inventoryId=i.id) AS stored,
      (SELECT ti.transferId FROM transfer_items ti JOIN transfers t ON ti.transferId=t.id
        WHERE ti.inventoryId=i.id AND t.status IN ('pending','approved','in_transit') LIMIT 1) AS activeTransferId,
      (SELECT ti.transferId FROM transfer_items ti WHERE ti.inventoryId=i.id ORDER BY ti.rowid DESC LIMIT 1) AS lastTransferId,
      (SELECT l.id FROM inventory_edit_logs l WHERE l.inventoryId=i.id ORDER BY l.rowid DESC LIMIT 1) AS latestEdit
    FROM positions i LEFT JOIN warehouses w ON w.id=i.warehouseId
    LEFT JOIN after_sale_records a ON a.reservedReplacementId=i.id AND a.deleted=0
    WHERE i.id IN (SELECT value FROM json_each(?)) AND ${scope.sql}
  `).all(JSON.stringify(ids), ...scope.params);
  const record = db.prepare<[string], StatusRecord>(`
    SELECT r.*,d.name,d.allowStockOperations FROM inventory_status_records r
      JOIN inventory_status_definitions d ON d.id=r.definitionId WHERE r.inventoryId=? AND r.closedAt IS NULL
  `);
  const movement = db.prepare<[string], Movement>(`
    SELECT id,movementType,referenceType,referenceId,actorId,warehouseId,createdAt,snapshot
    FROM inventory_movements WHERE inventoryId=? ORDER BY rowid DESC LIMIT 1
  `);
  for (const row of rows) {
    const current = record.get(row.id);
    const latest = movement.get(row.id);
    // Row identities distinguish two edits within one second, even if fields are changed back.
    const revision = revisionOf([row, current, latest?.id]);
    const fallback = current?.allowStockOperations ?? Number(row.status === "in_stock");
    const flags = {
      sales: (current?.allowSales ?? fallback) === 1,
      rentals: (current?.allowRentals ?? fallback) === 1,
      transfers: (current?.allowTransfers ?? fallback) === 1,
      supplierReturns: (current?.allowSupplierReturns ?? fallback) === 1,
    };
    result.set(row.id, { row, current, latest, revision, flags });
  }
  return result;
}

const linkedStatus = new Map([
  ["sold", "已售"], ["returning", "退供中"], ["returned", "已退供"], ["after_sale", "售后中"], ["renting", "出租中"],
]);

// A historical custom record without location evidence can still be corrected by its administrator.
export function blockedReason({ row, current }: Inspection, ownTransferId?: string) {
  if (!row.warehouseActive) return "管理仓已停用";
  if (row.exchangeNo != null) return `已被售后换货预留 ${row.exchangeNo}`;
  if (row.activeTransferId && row.activeTransferId !== ownTransferId) return `已被调拨单 ${row.transferNo} 占用`;
  if (row.rented) return "设备正在出租，请到租赁单办理归还";
  if (row.stored) return "设备在售后暂存，请到售后单办理回库";
  if (row.status !== "in_stock" && row.status !== "custom") return `${linkedStatus.get(row.status) || "设备状态受限"}，请到关联单据办理`;
  if ((current?.id ?? null) !== row.currentStatusRecordId || (row.status === "custom") !== !!current
    || (current && current.warehouseId !== row.warehouseId)) return "状态记录与设备不一致，请核对履历";
  return "";
}

export function canUndo({ row, current, latest }: Inspection, actorId: string) {
  if (!latest || latest.actorId !== actorId || latest.warehouseId !== row.warehouseId) return false;
  if (latest.snapshot) {
    try {
      const activity = JSON.parse(latest.snapshot)?.activity;
      if (activity && (activity.lastTransferId !== row.lastTransferId || activity.latestEdit !== row.latestEdit)) return false;
    } catch {
      return false;
    }
  }
  if (latest.movementType === "custom_status_end") return latest.referenceType === "inventory_status" && !current;
  if (latest.referenceId !== current?.id) return false;
  return (latest.movementType === "custom_status_start" && latest.referenceType === "inventory_status")
    || (latest.movementType === "custom_status_transition" && latest.referenceType === "inventory_status_transition");
}

export function describeStatus(entry: Inspection, actorId: string): StatusMachine {
  const { row, current, revision, flags } = entry;
  return {
    id: row.id, sn: row.sn, itemNumber: row.itemNumber ?? "", brand: row.displayBrand, model: row.model,
    warehouseId: row.warehouseId, warehouseName: row.warehouseName, status: row.status, destination: row.place,
    currentStatusRecordId: row.currentStatusRecordId, customStatusName: current?.name ?? "", revision,
    locationType: current?.locationType ?? "warehouse", location: current?.location ?? "",
    responsiblePerson: current?.responsiblePerson ?? "", businessCapabilities: flags,
    undoMovementId: canUndo(entry, actorId) ? entry.latest!.id : null,
  };
}

export function closeRecord(record: StatusRecord, actorId: string, now: string, result: string, referenceType: string, referenceId: string) {
  const closed = db.prepare(`
    UPDATE inventory_status_records SET closedAt=?, closedBy=?, resultNote=?, closingReferenceType=?, closingReferenceId=?
    WHERE id=? AND inventoryId=? AND closedAt IS NULL
  `).run(now, actorId, result, referenceType, referenceId, record.id, record.inventoryId);
  if (closed.changes !== 1) conflict("当前状态已变化，请重新核对");
}

type StatusEvent = {
  id?: string; type: string; referenceType: string; referenceId: string; note: string;
  next: "custom" | "in_stock"; snapshot: Record<string, unknown>;
};

export function statusEvent({ row }: Inspection, actorId: string, now: string, event: StatusEvent) {
  const activity = { lastTransferId: row.lastTransferId, latestEdit: row.latestEdit };
  const snapshot = JSON.stringify({ inventoryId: row.id, sn: row.sn, activity, ...event.snapshot });
  db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,referenceType,referenceId,
    actorId,note,statusFrom,statusTo,snapshot,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(event.id ?? randomUUID(), row.id, row.warehouseId, event.type, event.referenceType, event.referenceId,
      actorId, event.note, row.status, event.next, snapshot, now);
}
