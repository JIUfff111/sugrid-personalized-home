import db from "@/lib/db";
import { inventoryBrand } from "@/modules/catalog/brand";
import { destinations, positions, type Destination } from "@/modules/inventory/position";
import { describe, invalid, pageOf, text } from "@/lib/trade";
import type { SaleDesk, SaleDevice } from "@/modules/sales/types";

const purposes = {
  sale: { field: "allowSales", verb: "销售" },
  supplierReturn: { field: "allowSupplierReturns", verb: "退供" },
  rental: { field: "allowRentals", verb: "出租" },
  exchange: { field: "allowSales", verb: "换货" },
} as const;
export type StockPurpose = keyof typeof purposes;

export type Stock = Omit<SaleDevice, "product" | "config"> & {
  status: string; currentStatusRecordId: string | null; place: Destination; reason: string;
  supplierId: string; supplierName: string; purchaseOrderId: string; purchaseOrderNo: string; purchaseItemId: string;
  year: number | null; cpu: string; gpu: string | null; screen: string; touchScreen: number | null; color: string | null;
};

// Eligibility is re-evaluated in the same transaction that writes the document.
function candidates(purpose: StockPurpose) {
  const { field, verb } = purposes[purpose];
  const allowedPlaces = purpose === "exchange" ? "'current_stock'" : "'current_stock','external'";
  return `WITH ${positions}, candidates AS (
  SELECT i.id,i.sn,COALESCE(i.itemNumber,'') AS itemNumber,i.productType,${inventoryBrand} AS brand,i.model,i.year,
    i.cpu,i.ram,i.storage,i.gpu,i.screen,i.touchScreen,i.color,i.purchasePrice,i.warehouseId,i.createdAt,
    i.supplierId,i.supplierName,i.purchaseOrderId,po.purchaseNo AS purchaseOrderNo,i.purchaseItemId,
    i.status,i.currentStatusRecordId,i.place,COALESCE(w.name,w.warehouseName,'') AS warehouseName,
    COALESCE(d.name,'') AS customStatusName,
    CASE WHEN a.id IS NOT NULL THEN '已被售后换货预留 ' || a.afterSaleNo
      WHEN i.transferNo IS NOT NULL THEN '已被调拨单占用 ' || i.transferNo
      WHEN w.status IS NOT 'active' THEN '归属仓已停用或不存在'
      WHEN i.place NOT IN (${allowedPlaces}) THEN '不可${verb}'
      WHEN i.status='custom' AND COALESCE(r.${field},d.allowStockOperations,0) <> 1 THEN '当前状态暂停${verb}'
      WHEN i.status='in_stock' AND EXISTS(SELECT 1 FROM inventory_status_records s WHERE s.inventoryId=i.id AND s.closedAt IS NULL)
        THEN '库存状态待核实'
      ELSE '' END AS reason
  FROM positions i LEFT JOIN warehouses w ON w.id=i.warehouseId
  LEFT JOIN purchase_orders po ON po.id=i.purchaseOrderId
  LEFT JOIN inventory_status_records r ON r.id=i.currentStatusRecordId
  LEFT JOIN inventory_status_definitions d ON d.id=i.definitionId
  LEFT JOIN after_sale_records a ON a.reservedReplacementId=i.id AND a.deleted=0
)`;
}

function show(row: Stock, purpose: StockPurpose): SaleDevice {
  const { id, sn, itemNumber, warehouseId, warehouseName, ram, storage, productType, brand, model, customStatusName, purchasePrice } = row;
  const item = { id, sn, itemNumber, ...describe(row), warehouseId, warehouseName, ram, storage, productType, brand, model, customStatusName, purchasePrice };
  if (purpose !== "supplierReturn") return item;
  const { supplierId, supplierName, purchaseOrderId, purchaseOrderNo } = row;
  return { ...item, supplierId, supplierName, purchaseOrderId, purchaseOrderNo };
}

export function stockById(ids: string[], purpose: StockPurpose = "sale") {
  const rows = db.prepare<[string], Stock>(`${candidates(purpose)} SELECT * FROM candidates WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids));
  return new Map(rows.map(row => [row.id, row]));
}

export function blocked(row: Stock) {
  return row.reason.startsWith("不可") ? `设备${destinations[row.place]}，${row.reason}` : row.reason;
}

function batch(ids: string[], scans: string[], warehouseId: string, supplier: string, purpose: StockPurpose) {
  if (scans.length > 100) invalid("每次最多查询 100 条序列号或编号");
  const keys = scans.map(value => value.toLowerCase());
  const rows = scans.length ? db.prepare<[string], Stock>(`${candidates(purpose)}, terms AS (SELECT value FROM json_each(?))
    SELECT * FROM candidates WHERE lower(sn) IN terms OR lower(itemNumber) IN terms`).all(JSON.stringify(keys)) : [];
  const matched = new Map<string, Stock[]>();
  for (const row of rows) {
    for (const key of new Set([row.sn.toLowerCase(), row.itemNumber.toLowerCase()])) {
      if (key) matched.set(key, [...matched.get(key) ?? [], row]);
    }
  }
  const direct = ids.length ? stockById(ids, purpose) : new Map<string, Stock>();
  const seen = new Set<string>();
  const rejected: SaleDesk["rejected"] = [];
  const items: SaleDevice[] = [];
  let duplicates = 0;
  for (const [index, value] of [...ids, ...scans].entries()) {
    const byId = index < ids.length;
    const key = byId ? `id:${value}` : `scan:${value.toLowerCase()}`;
    const matches = byId ? [direct.get(value)] : matched.get(value.toLowerCase()) ?? [];
    const row = matches[0];
    if (seen.has(key) || (matches.length === 1 && row && seen.has(`id:${row.id}`))) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (!row || (warehouseId && row.warehouseId !== warehouseId)) rejected.push({ value, reason: "未找到设备" });
    else if (matches.length > 1) rejected.push({ value, reason: "序列号或编号对应多台设备，请手动选择" });
    else {
      seen.add(`id:${row.id}`);
      if (row.reason) rejected.push({ value, reason: blocked(row) });
      else if (supplier && row.supplierId !== supplier) rejected.push({ value, reason: `采购供应商为${row.supplierName}，与本单不同` });
      else items.push(show(row, purpose));
    }
  }
  return { items, rejected, duplicates, total: items.length, page: 1, pageSize: items.length };
}

export function searchStock(params: URLSearchParams, purpose: StockPurpose) {
  const supplier = purpose === "supplierReturn" ? text(params.get("supplierId")) : "";
  const warehouseId = text(params.get("warehouseId"));
  const ids = params.getAll("inventoryId").map(text).filter(Boolean);
  const scans = params.getAll("sn").map(text).filter(Boolean);
  if (ids.length || scans.length) return batch(ids, scans, warehouseId, supplier, purpose);
  const terms = text(params.get("search") || params.get("q")).toLowerCase().split(/\s+/).filter(Boolean);
  const query = `${candidates(purpose)}, terms AS (SELECT value FROM json_each(@terms)), hits AS (
    SELECT *, ROW_NUMBER() OVER (ORDER BY createdAt DESC,id) AS position, COUNT(*) OVER () AS total
    FROM candidates WHERE reason='' AND (@warehouse = '' OR warehouseId=@warehouse)
      AND (@supplier='' OR supplierId=@supplier)
      AND NOT EXISTS (SELECT 1 FROM terms WHERE instr(lower(concat_ws(' ',sn,itemNumber,productType,brand,model,year,
        cpu,ram,gpu,storage,screen,color,supplierName,purchaseOrderNo,warehouseName)),value)=0)
  ) SELECT * FROM hits WHERE CAST((position-1)/@size AS INTEGER) = MIN(@page-1, CAST((total-1)/@size AS INTEGER)) ORDER BY position`;
  const { page, pageSize } = pageOf(Number.MAX_SAFE_INTEGER, params, 100);
  const args = { supplier, warehouse: warehouseId, terms: JSON.stringify(terms), page, size: pageSize };
  const rows = db.prepare<typeof args, Stock & { total: number }>(query).all(args);
  return { items: rows.map(row => show(row, purpose)), rejected: [], duplicates: 0, ...pageOf(rows[0]?.total ?? 0, params, 100) };
}
