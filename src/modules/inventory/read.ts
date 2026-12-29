import db from "@/lib/db";
import { assertInventoryView, AuthError, warehouseScope, type SessionUser } from "@/lib/auth";
import { beijingDate } from "@/modules/dashboard/period";
import { deviceEvents, movementLabel } from "./events";
import { destinations, positions, type Destination } from "./position";
import { inventoryQuery } from "./query";
import { elapsed, recentEntries } from "./timing";

type Scope = ReturnType<typeof warehouseScope>;
type Model = { warehouseId: string; productType: string; brand: string; model: string };
type Item = {
  id: string; status: string; warehouseId: string; warehouse: string; sn: string; code: string;
  type: string; brand: string; model: string; year: string; cpu: string; gpu: string; ram: string;
  storage: string; screen: string; touchScreen: string; color: string; remarks: string; skuNote: string;
  place: Destination; customStatusId: string; customStatusName: string; reservation: string;
  rentalId?: string; serviceId?: string; reservationType: "after_sale" | "transfer" | "";
  cost?: number; firstDate: string; firstWarehouse: string; supplier: string; purchaseNo: string; purchaseOrderId?: string; dueDate: string;
  unlocked: number; sales: number; rentals: number; transfers: number; supplierReturns: number; paused: number;
};

const operations = ["sales", "rentals", "transfers", "supplierReturns"] as const;

function machines(scope: Scope, role: SessionUser["role"]) {
  return `WITH ${positions}, machines AS (
    SELECT i.id, i.status, i.createdAt, COALESCE(i.warehouseId, '') AS warehouseId,
      COALESCE(NULLIF(w.name,''), w.warehouseName, w.code, '') AS warehouse,
      i.sn, COALESCE(i.itemNumber, '') AS code, i.productType AS type, i.brand, i.model,
      COALESCE(CAST(i.year AS TEXT), '') AS year, i.cpu, i.ram, i.storage, i.screen,
      COALESCE(i.gpu, '') AS gpu, COALESCE(i.color, '') AS color, COALESCE(CAST(i.touchScreen AS TEXT), '') AS touchScreen,
      COALESCE(i.remark, '') AS remarks, COALESCE(i.skuRemark, '') AS skuNote,
      COALESCE(date(i.inboundDate), '') AS firstDate, COALESCE(origin.name, '') AS firstWarehouse,
      i.supplierName AS supplier, COALESCE(po.purchaseNo, '') AS purchaseNo, i.saleOrderNo,
      ${role !== "viewer" ? "i.purchasePrice AS cost," : ""}
      ${role === "admin" ? "CASE WHEN po.deleted = 0 THEN po.id END AS purchaseOrderId," : ""}
      ${role === "admin" ? `i.rentalRecordId AS rentalId, COALESCE(a.id, CASE WHEN i.status='after_sale' THEN (
        SELECT t.id FROM after_sale_records t LEFT JOIN after_sale_stock s ON s.afterSaleId=t.id
        WHERE t.deleted=0 AND t.inventoryId=i.id AND (t.status IN ('created','received','processing') OR s.stockStatus='stored')
        ORDER BY t.rowid DESC LIMIT 1) END) AS serviceId,` : ""}
      i.place, COALESCE(i.dueDate, '') AS dueDate, COALESCE(i.definitionId, '') AS customStatusId,
      COALESCE(d.name, '') AS customStatusName, COALESCE(a.afterSaleNo, i.transferNo, '') AS reservation,
      CASE WHEN a.id IS NOT NULL THEN 'after_sale' WHEN i.transferNo IS NOT NULL THEN 'transfer' ELSE '' END AS reservationType,
      i.place IN ('current_stock','external') AND w.status = 'active' AND i.transferNo IS NULL AND a.id IS NULL AS unlocked,
      COALESCE(loc.allowSales, d.allowStockOperations, i.status = 'in_stock') AS sales,
      COALESCE(loc.allowRentals, d.allowStockOperations, i.status = 'in_stock') AS rentals,
      COALESCE(loc.allowTransfers, d.allowStockOperations, i.status = 'in_stock') AS transfers,
      COALESCE(loc.allowSupplierReturns, d.allowStockOperations, i.status = 'in_stock') AS supplierReturns,
      i.status = 'custom' AND COALESCE(loc.allowSales, d.allowStockOperations) = 0
        AND COALESCE(loc.allowRentals, d.allowStockOperations) = 0
        AND COALESCE(loc.allowTransfers, d.allowStockOperations) = 0
        AND COALESCE(loc.allowSupplierReturns, d.allowStockOperations) = 0 AS paused
    FROM positions i
    LEFT JOIN warehouses w ON w.id = i.warehouseId
    LEFT JOIN purchase_orders po ON po.id = i.purchaseOrderId
    LEFT JOIN warehouses origin ON origin.id = po.warehouseId
    LEFT JOIN inventory_status_records loc ON loc.id = i.currentStatusRecordId AND loc.inventoryId = i.id AND loc.closedAt IS NULL
    LEFT JOIN inventory_status_definitions d ON d.id = i.definitionId
    LEFT JOIN after_sale_records a ON a.reservedReplacementId = i.id AND a.deleted = 0
    WHERE ${scope.sql}
  )`;
}

function present(row: Item, today: string, history: ReturnType<typeof recentEntries>) {
  const { id, status, warehouseId, warehouse, sn, code, type, brand, model, year, cpu, ram, gpu,
    storage, screen, color, touchScreen, remarks, skuNote, reservation, customStatusId, customStatusName } = row;
  const dueDate = row.place === "renting" ? row.dueDate : "";
  const entry = history.get(id);
  const date = entry ? entry.date : row.firstDate;
  const days = row.place === "current_stock" && date && date >= row.firstDate ? elapsed(today, date) : null;
  const spec = [cpu, ram, gpu, storage, screen, color].filter(Boolean).join(" · ");
  const business: string[] = row.unlocked ? operations.filter(key => row[key]) : [];
  if (row.paused) business.push("paused");
  const source = entry ? movementLabel(entry.event) : "采购入库";
  return {
    id, status, warehouseId, warehouse, sn, code, type, brand, model, year, cpu, ram, gpu, spec,
    storage, screen, color, touchScreen, remarks, skuNote, reservation, customStatusId, customStatusName,
    destination: destinations[row.place], reservationType: row.reservationType, business, days, dueDate, overdue: !!dueDate && dueDate < today,
    date: date || "", inboundDays: elapsed(today, row.firstDate), source, from: row.supplier,
    inbound: { date: row.firstDate, warehouse: row.firstWarehouse, supplier: row.supplier, purchaseNo: row.purchaseNo },
    ...(row.rentalId && row.status === "renting" ? { rentalId: row.rentalId } : {}),
    ...(row.serviceId ? { serviceId: row.serviceId } : {}),
    ...(row.purchaseOrderId ? { purchaseOrderId: row.purchaseOrderId } : {}),
    ...(row.cost === undefined ? {} : { cost: row.cost }),
  };
}

function inventoryFilters(scope: Scope) {
  const models = db.prepare<string[], Model>(`
    SELECT DISTINCT COALESCE(i.warehouseId, '') AS warehouseId, i.productType, i.brand, i.model FROM inventory i
    WHERE i.deleted = 0 AND ${scope.sql} ORDER BY i.brand COLLATE NOCASE, i.model COLLATE NOCASE
  `).all(...scope.params);
  const customStatuses = db.prepare<string[], { id: string; name: string }>(`
    SELECT DISTINCT d.id, d.name FROM inventory_status_definitions d
    JOIN inventory_status_records r ON r.definitionId = d.id AND r.closedAt IS NULL
    JOIN inventory i ON i.id = r.inventoryId AND i.currentStatusRecordId = r.id
    WHERE i.deleted = 0 AND ${scope.sql} ORDER BY d.name COLLATE NOCASE
  `).all(...scope.params);
  return { models, customStatuses };
}

function overview(scope: Scope, selected: string | null, showCost: boolean) {
  type Group = { warehouseId: string; place: Destination; count: number; cents?: number };
  const groups = db.prepare<string[], Group>(`
    WITH ${positions}
    SELECT i.warehouseId, i.place, COUNT(*) AS count
      ${showCost ? ", SUM(ROUND(i.purchasePrice * 100)) AS cents" : ""}
    FROM positions i WHERE ${scope.sql} GROUP BY i.warehouseId, i.place
  `).all(...scope.params);
  const places: Record<string, number> = { all: 0 };
  for (const key of Object.keys(destinations)) places[key] = 0;
  const warehouseStock: { warehouseId: string; count: number }[] = [];
  let allWarehouseStock = 0, cents = 0;
  for (const row of groups) {
    if (row.place === "current_stock") {
      warehouseStock.push({ warehouseId: row.warehouseId, count: row.count });
      allWarehouseStock += row.count;
    }
    if (selected && selected !== row.warehouseId) continue;
    places[row.place] += row.count;
    places.all += row.count;
    if (row.place === "current_stock") cents += row.cents ?? 0;
  }
  return {
    warehouseStock, allWarehouseStock,
    stats: { places, inStock: places.current_stock, ...(showCost ? { inStockCost: cents / 100 } : {}) },
  };
}

export function readInventory(user: SessionUser, params: URLSearchParams, now = new Date()) {
  assertInventoryView(user);
  const canViewAmount = user.role !== "viewer";
  const query = inventoryQuery(params, canViewAmount);
  const warehouse = params.get("warehouseId");
  return db.transaction(() => {
    const all = warehouseScope(user, null, "i");
    const selected = warehouseScope(user, warehouse, "i");
    const rows = machines(selected, user.role);
    // Run potentially expensive filters once. Rank only identifiers and totals,
    // then project the selected page, including when a stale page was requested.
    type Hit = { id: string; total: number; cents?: number };
    const hits = db.prepare<(string | number)[], Hit>(`
      ${rows}, ranked AS (
        SELECT id, ROW_NUMBER() OVER (ORDER BY ${query.order}) AS position, COUNT(*) OVER () AS total
          ${canViewAmount ? ", SUM(ROUND(cost * 100)) OVER () AS cents" : ""}
        FROM machines ${query.clause}
      )
      SELECT * FROM ranked
      WHERE CAST((position - 1) / ? AS INTEGER) = MIN(?, CAST((total - 1) / ? AS INTEGER))
    `).all(...selected.params, ...query.values, query.pageSize, query.page - 1, query.pageSize);
    const total = hits[0]?.total ?? 0;
    const totalPages = Math.ceil(total / query.pageSize);
    const page = Math.min(query.page, Math.max(1, totalPages));
    const records = hits.length ? db.prepare<string[], Item>(`
      ${rows} SELECT * FROM machines WHERE id IN (${hits.map(() => "?")}) ORDER BY ${query.order}
    `).all(...selected.params, ...hits.map(hit => hit.id)) : [];
    const history = recentEntries(records.filter(row => row.place === "current_stock").map(row => row.id));
    const today = beijingDate(now);
    return {
      items: records.map(row => present(row, today, history)), total, totalPages, page, pageSize: query.pageSize,
      events: params.get("inventoryId")?.trim() && records.length === 1 ? deviceEvents(user, records[0].id) : [],
      canViewAmount, ...(canViewAmount ? { matchedCost: (hits[0]?.cents ?? 0) / 100 } : {}),
      filters: inventoryFilters(all), ...overview(all, warehouse, canViewAmount),
    };
  })();
}

// Reports use the list's exact scope and stable order, independent of screen pagination.
// Bound the timeline lookup to a batch even when exporting the entire inventory.
export function* reportRows(user: SessionUser, params: URLSearchParams, today: string) {
  assertInventoryView(user);
  if (user.role === "viewer") throw new AuthError("FORBIDDEN", "只读账号无法分析或导出库存");
  const scope = warehouseScope(user, params.get("warehouseId"), "i");
  const query = inventoryQuery(params, true);
  type ReportItem = Item & { cents: number };
  const source = db.prepare<string[], ReportItem>(`${machines(scope, user.role)}
    SELECT *, ROUND(cost * 100) AS cents FROM machines ${query.clause} ORDER BY ${query.order}`);
  function* expand(batch: ReportItem[]) {
    const history = recentEntries(batch.filter(row => row.place === "current_stock").map(row => row.id));
    for (const row of batch) yield { item: present(row, today, history), cents: row.cents };
  }
  let batch: ReportItem[] = [];
  for (const item of source.iterate(...scope.params, ...query.values)) {
    batch.push(item);
    if (batch.length === 500) {
      yield* expand(batch);
      batch = [];
    }
  }
  yield* expand(batch);
}

export type InventoryData = ReturnType<typeof readInventory>;
export type InventoryItem = InventoryData["items"][number];
