import db from "@/lib/db";
import { purchaseBrand } from "@/modules/catalog/brand";
import { purchaseQuery } from "./query";

type Order = {
  id: string; purchaseNo: string; supplierOrderNo: string; supplierId: string; supplierName: string;
  purchaseDate: string; warehouseId: string; warehouseName: string | null; purchasedBy: string; purchasedByName: string;
  revision: number; isInbounded: number; totalQuantity: number; totalAmount: number;
  remark: string | null; createdAt: string; updatedAt: string;
};
type Machine = {
  id: string; productType: string; brand: string; model: string; year: number | null;
  sn: string; itemNumber: string; color: string | null;
};
type DetailItem = Machine & {
  skuId: string | null; manualSkuId: string | null; cpu: string; gpu: string | null; ram: string;
  storage: string; screen: string; touchScreen: number | null; purchasePrice: number;
  remark: string | null; skuRemark: string | null; inventoryId: string | null;
  inventoryStatus: string | null; inventoryWarehouseName: string | null;
};
type Summary = { orderCount: number; machineCount: number; totalAmount: number; draftCount: number };
type Supplier = { id: string; name: string };
type Sample = Machine & { purchaseOrderId: string; itemCount: number; matched: number };

const orderHeader = `
  SELECT po.id, po.purchaseNo, po.supplierOrderNo, po.supplierId, po.supplierName, po.purchaseDate,
    po.warehouseId, COALESCE(NULLIF(w.name,''), NULLIF(w.warehouseName,''), w.code) AS warehouseName,
    po.purchasedBy, COALESCE(NULLIF(u.realName,''), NULLIF(u.username,''), po.purchasedBy) AS purchasedByName,
    po.revision, po.isInbounded, po.totalQuantity, po.totalAmount, po.remark, po.createdAt, po.updatedAt
  FROM purchase_orders po
    LEFT JOIN warehouses w ON w.id = po.warehouseId
    LEFT JOIN users u ON u.id = po.purchasedBy`;

const serial = `CASE WHEN substr(pi.sn,1,8) = '__draft_' THEN '' ELSE pi.sn END`;
const machine = `pi.id, pi.productType, ${purchaseBrand} AS brand, pi.model, pi.year, pi.color,
  ${serial} AS sn, COALESCE(pi.itemNumber, '') AS itemNumber`;

export function purchaseDetail(id: string) {
  return db.transaction(() => {
    const order = db.prepare<[string], Order>(`${orderHeader} WHERE po.id = ? AND po.deleted = 0`).get(id);
    if (!order) return;
    // Use the immutable line identifier, even when SNs are missing or have since been reused.
    const rows = db.prepare<{ id: string }, DetailItem>(`
      WITH stock AS (
        SELECT id, warehouseId, status, purchaseItemId,
          ROW_NUMBER() OVER (PARTITION BY purchaseItemId ORDER BY createdAt DESC, id DESC) AS position
        FROM inventory WHERE deleted = 0 AND purchaseOrderId = @id
      )
      SELECT ${machine}, pi.skuId, pi.manualSkuId, pi.cpu, pi.ram, pi.gpu, pi.storage, pi.screen, pi.touchScreen,
        pi.purchasePrice, pi.remark, pi.skuRemark, i.id AS inventoryId, i.status AS inventoryStatus,
        COALESCE(NULLIF(w.name,''), NULLIF(w.warehouseName,''), w.code) AS inventoryWarehouseName
      FROM purchase_items pi
        LEFT JOIN stock i ON i.purchaseItemId = pi.id AND i.position = 1
        LEFT JOIN warehouses w ON w.id = i.warehouseId
      WHERE pi.deleted = 0 AND pi.purchaseOrderId = @id ORDER BY pi.linePosition, pi.createdAt, pi.id
    `).all({ id });
    const items = rows.map(row => ({ ...row, touchScreen: row.touchScreen == null ? null : Boolean(row.touchScreen) }));
    return { ...order, items };
  })();
}

const machineSearch = [serial, "pi.itemNumber", `${purchaseBrand} || ' ' || pi.model`, "pi.color", "pi.productType",
  "pi.cpu", "pi.ram", "pi.gpu", "pi.storage", "pi.screen"]
  .map(field => `instr(lower(${field}), lower(@search)) > 0`).join(" OR ");

// Keep whole orders in both totals and pagination when only one machine matched.
const where = `WHERE po.deleted = 0
  AND (@status IS NULL OR po.isInbounded = @status)
  AND (@supplier = '' OR po.supplierId = @supplier)
  AND (@dateFrom = '' OR po.purchaseDate >= @dateFrom) AND (@dateTo = '' OR po.purchaseDate <= @dateTo)
  AND (@min IS NULL OR po.totalAmount >= @min) AND (@max IS NULL OR po.totalAmount <= @max)
  AND (@search = '' OR instr(lower(po.purchaseNo), lower(@search)) > 0
    OR instr(lower(po.supplierOrderNo), lower(@search)) > 0 OR instr(lower(po.supplierName), lower(@search)) > 0
    OR po.id IN (SELECT pi.purchaseOrderId FROM purchase_items pi WHERE pi.deleted = 0 AND (${machineSearch})))`;

function pageSamples(ids: string[], search: string) {
  if (!ids.length) return new Map<string, Sample>();
  const samples = db.prepare<{ ids: string; search: string }, Sample>(`
    WITH candidates AS (
      SELECT ${machine}, pi.purchaseOrderId, pi.createdAt, pi.linePosition,
        CASE WHEN @search = '' THEN 3
          WHEN lower(${serial}) = lower(@search) OR lower(pi.itemNumber) = lower(@search) THEN 0
          WHEN instr(lower(${serial}), lower(@search)) OR instr(lower(pi.itemNumber), lower(@search)) THEN 1
          WHEN ${machineSearch} THEN 2 ELSE 3 END AS priority
      FROM purchase_items pi WHERE pi.deleted = 0 AND pi.purchaseOrderId IN (SELECT value FROM json_each(@ids))
    ), ranked AS (
      SELECT *, COUNT(*) OVER (PARTITION BY purchaseOrderId) AS itemCount,
        ROW_NUMBER() OVER (PARTITION BY purchaseOrderId ORDER BY priority, linePosition, createdAt, id) AS position
      FROM candidates
    )
    SELECT id, productType, brand, model, year, color, sn, itemNumber, purchaseOrderId, itemCount, priority < 3 AS matched
    FROM ranked WHERE position = 1
  `).all({ ids: JSON.stringify(ids), search });
  return new Map(samples.map(sample => [sample.purchaseOrderId, sample]));
}

export function purchaseList(params: URLSearchParams) {
  const { values, orderBy, pageSize, page: requested } = purchaseQuery(params);
  return db.transaction(() => {
    const summary = db.prepare<typeof values, Summary>(`
      SELECT COUNT(*) AS orderCount, COALESCE(SUM(po.totalQuantity), 0) AS machineCount,
        COALESCE(SUM(po.totalAmount), 0) AS totalAmount, COUNT(*) FILTER (WHERE po.isInbounded = 0) AS draftCount
      FROM purchase_orders po ${where}
    `).get(values)!;
    const total = summary.orderCount;
    const totalPages = Math.ceil(total / pageSize);
    const page = Math.min(requested, totalPages || 1);
    const bindings = { ...values, pageSize, offset: (page - 1) * pageSize };
    const rows = db.prepare<typeof bindings, Order>(`
      ${orderHeader} ${where} ORDER BY ${orderBy} LIMIT @pageSize OFFSET @offset
    `).all(bindings);
    const samples = pageSamples(rows.map(row => row.id), values.search);
    const items = rows.map(row => ({ ...row, sample: samples.get(row.id) ?? null }));
    const suppliers = db.prepare<[], Supplier>(`
      SELECT po.supplierId AS id, COALESCE(NULLIF(s.supplierName, ''), MAX(po.supplierName)) AS name
      FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplierId
      WHERE po.deleted = 0 GROUP BY po.supplierId ORDER BY name COLLATE NOCASE, po.supplierId
    `).all();
    return { items, total, page, pageSize, totalPages, summary, suppliers };
  })();
}

export type PurchaseListData = ReturnType<typeof purchaseList>;
export type PurchaseDetailData = NonNullable<ReturnType<typeof purchaseDetail>>;
