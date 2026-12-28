import type Database from "better-sqlite3";

export type Reader = Pick<Database.Database, "prepare">;
type Warehouse = { id: string; code: string; name: string; status: string; isDefault: number };

export function activeWarehouses(db: Reader, assignedTo?: string) {
  return db.prepare<{ assignedTo: string | null }, Warehouse>(`
    SELECT w.id, w.code, COALESCE(NULLIF(w.name, ''), w.warehouseName, w.code) AS name, w.status, w.isDefault
    FROM warehouses w
    WHERE w.status = 'active' AND (@assignedTo IS NULL OR EXISTS (
      SELECT 1 FROM user_warehouses u WHERE u.userId = @assignedTo AND u.warehouseId = w.id
    ))
    ORDER BY w.isDefault DESC, name COLLATE NOCASE, w.id
  `).all({ assignedTo: assignedTo ?? null });
}

export { stockByWarehouse } from "@/modules/inventory/position";

type PendingOrder = {
  id: string; purchaseNo: string; supplierName: string; purchaseDate: string;
  totalQuantity: number; totalAmount: number; isInbounded: number; createdAt: string;
};

export function pendingWork(db: Reader, canViewInventory: boolean) {
  const pendingOrders = db.prepare<[], PendingOrder>(`
    SELECT id, purchaseNo, supplierName, purchaseDate, totalQuantity, totalAmount, isInbounded, createdAt
    FROM purchase_orders WHERE deleted = 0 AND isInbounded = 0
    ORDER BY purchaseDate, createdAt, id LIMIT 5
  `).all();
  const pendingOrderCount = db.prepare("SELECT COUNT(*) FROM purchase_orders WHERE deleted = 0 AND isInbounded = 0").pluck().get() as number;
  const pendingReturnCount = canViewInventory
    ? db.prepare("SELECT COUNT(*) FROM return_orders WHERE deleted = 0 AND status = 'returning'").pluck().get() as number
    : 0;
  return { pendingOrders, pendingOrderCount, pendingReturnCount };
}

type Sale = { id: string; saleDate: string; items: string };
export type SaleLine = {
  inventoryId: string; salesRecordId: string; itemType: string; afterSaleId: string | null;
  sellingPrice: number; purchasePrice: number; profit: number; snapshot: string | null;
};

export function salesSnapshots(db: Reader, period: { dateFrom: string; dateTo: string }) {
  const range = [period.dateFrom, period.dateTo] as const;
  const filter = `s.deleted = 0 AND COALESCE(NULLIF(s.status, ''), 'completed') = 'completed'
    AND s.saleDate BETWEEN ? AND ?`;
  const sales = db.prepare<[string, string], Sale>(`
    SELECT s.id, s.saleDate, s.items FROM sales_records s WHERE ${filter} ORDER BY s.saleDate, s.id
  `).all(...range);
  const lines = db.prepare<[string, string], SaleLine>(`
    SELECT l.inventoryId, l.salesRecordId, l.itemType, l.afterSaleId, l.sellingPrice, l.purchasePrice, l.profit, l.snapshot
    FROM sales_record_items l JOIN sales_records s ON s.id = l.salesRecordId
    WHERE ${filter} ORDER BY l.createdAt, l.id
  `).all(...range);
  return { sales, lines };
}
