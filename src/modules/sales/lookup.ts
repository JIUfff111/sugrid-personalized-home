import db from "@/lib/db";
import { destinations, positions, type Destination } from "@/modules/inventory/position";
import { activeChannels } from "./channels";
import { describe, invalid, pageOf, text } from "./common";
import { recentSales, warehouses } from "./records";
import type { SaleDesk, SaleDevice } from "./types";

export type Stock = Omit<SaleDevice, "product" | "config"> & {
  status: string; currentStatusRecordId: string | null; place: Destination; reason: string;
  year: number | null; cpu: string; gpu: string | null; screen: string; touchScreen: number | null; color: string | null;
};

// One eligibility expression for search, individual scans and the final write
// transaction. A permitted external custody record can still be sold.
const stock = `WITH ${positions}, candidates AS (
  SELECT i.id,i.sn,COALESCE(i.itemNumber,'') AS itemNumber,i.productType,i.brand,i.model,i.year,
    i.cpu,i.ram,i.storage,i.gpu,i.screen,i.touchScreen,i.color,i.purchasePrice,i.warehouseId,i.createdAt,
    i.supplierName,i.status,i.currentStatusRecordId,i.place,COALESCE(w.name,w.warehouseName,'') AS warehouseName,
    COALESCE(d.name,'') AS customStatusName,
    CASE WHEN a.id IS NOT NULL THEN '已被售后换货预留 ' || a.afterSaleNo
      WHEN i.transferNo IS NOT NULL THEN '已被调拨单占用 ' || i.transferNo
      WHEN w.status IS NOT 'active' THEN '归属仓已停用或不存在'
      WHEN i.place NOT IN ('current_stock','external') THEN '不可销售'
      WHEN i.status='custom' AND COALESCE(r.allowSales,d.allowStockOperations,0) <> 1 THEN '当前状态暂停销售'
      WHEN i.status='in_stock' AND EXISTS(SELECT 1 FROM inventory_status_records s WHERE s.inventoryId=i.id AND s.closedAt IS NULL)
        THEN '库存状态待核实'
      ELSE '' END AS reason
  FROM positions i LEFT JOIN warehouses w ON w.id=i.warehouseId
  LEFT JOIN inventory_status_records r ON r.id=i.currentStatusRecordId
  LEFT JOIN inventory_status_definitions d ON d.id=i.definitionId
  LEFT JOIN after_sale_records a ON a.reservedReplacementId=i.id AND a.deleted=0
)`;

function show(row: Stock): SaleDevice {
  const { id, sn, itemNumber, warehouseId, warehouseName, ram, storage, productType, brand, model, customStatusName, purchasePrice } = row;
  return { id, sn, itemNumber, ...describe(row), warehouseId, warehouseName, ram, storage, productType, brand, model, customStatusName, purchasePrice };
}

export function stockById(ids: string[]) {
  const rows = db.prepare<[string], Stock>(`${stock} SELECT * FROM candidates WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids));
  return new Map(rows.map(row => [row.id, row]));
}

export function blocked(row: Stock) {
  return row.reason === "不可销售" ? `设备${destinations[row.place]}，不可销售` : row.reason;
}

function batch(ids: string[], scans: string[], warehouseId: string) {
  if (scans.length > 100) invalid("每次最多查询 100 条序列号或编号");
  const keys = scans.map(value => value.toLowerCase());
  const rows = scans.length ? db.prepare<[string], Stock>(`${stock}, terms AS (SELECT value FROM json_each(?))
    SELECT * FROM candidates WHERE lower(sn) IN terms OR lower(itemNumber) IN terms`).all(JSON.stringify(keys)) : [];
  const matched = new Map<string, Stock[]>();
  for (const row of rows) {
    for (const key of new Set([row.sn.toLowerCase(), row.itemNumber.toLowerCase()])) {
      if (key) matched.set(key, [...matched.get(key) ?? [], row]);
    }
  }
  const direct = ids.length ? stockById(ids) : new Map<string, Stock>();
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
      else items.push(show(row));
    }
  }
  return { items, rejected, duplicates, total: items.length, page: 1, pageSize: items.length };
}

function search(params: URLSearchParams) {
  const warehouseId = text(params.get("warehouseId"));
  const ids = params.getAll("inventoryId").map(text).filter(Boolean);
  const scans = params.getAll("sn").map(text).filter(Boolean);
  if (ids.length || scans.length) return batch(ids, scans, warehouseId);
  const terms = text(params.get("search") || params.get("q")).toLowerCase().split(/\s+/).filter(Boolean);
  const query = `${stock}, terms AS (SELECT value FROM json_each(@terms)), hits AS (
    SELECT *, ROW_NUMBER() OVER (ORDER BY createdAt DESC,id) AS position, COUNT(*) OVER () AS total
    FROM candidates WHERE reason='' AND (@warehouse = '' OR warehouseId=@warehouse)
      AND NOT EXISTS (SELECT 1 FROM terms WHERE instr(lower(concat_ws(' ',sn,itemNumber,productType,brand,model,year,
        cpu,ram,gpu,storage,screen,color,supplierName,warehouseName)),value)=0)
  ) SELECT * FROM hits WHERE CAST((position-1)/@size AS INTEGER) = MIN(@page-1, CAST((total-1)/@size AS INTEGER)) ORDER BY position`;
  const { page, pageSize } = pageOf(Number.MAX_SAFE_INTEGER, params, 100);
  const args = { warehouse: warehouseId, terms: JSON.stringify(terms), page, size: pageSize };
  const rows = db.prepare<typeof args, Stock & { total: number }>(query).all(args);
  return { items: rows.map(show), rejected: [], duplicates: 0, ...pageOf(rows[0]?.total ?? 0, params, 100) };
}

export function saleDesk(params: URLSearchParams): SaleDesk {
  const lookup = params.get("lookup") === "1";
  return db.transaction(() => ({
    ...search(params), channels: lookup ? [] : activeChannels(), records: lookup ? [] : recentSales(),
    warehouses: lookup ? [] : warehouses(true),
  }))();
}
