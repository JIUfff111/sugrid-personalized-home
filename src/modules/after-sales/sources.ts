import db from "@/lib/db";
import { conflict, describe, pageOf, text } from "@/lib/trade";
import { revisionOf } from "@/modules/inventory/action-support";
import { positions } from "@/modules/inventory/position";

type Sold = {
  inventoryId: string; sn: string; itemNumber: string; status: string; place: string; brand: string; model: string; year: number | null;
  warehouseId: string; warehouseName: string; sellingPrice: number | null; purchasePrice: number;
  saleChannel: string | null; saleOrderNo: string | null; soldDate: string | null; activeNo: string | null;
};

type Source = {
  salesRecordId: string; recordNo: string; saleOrderNo: string; saleChannel: string; saleDate: string;
  sellingPrice: number | null; purchasePrice: number | null; warehouseId: string | null; sn: string | null; status: string;
};

const stock = `WITH ${positions}
  SELECT i.id AS inventoryId, i.sn, COALESCE(i.itemNumber,'') AS itemNumber,i.status,i.place,i.brand,i.model,i.year,
    i.cpu,i.ram,i.storage,i.gpu,i.screen,i.color,i.touchScreen,i.warehouseId,coalesce(w.name,w.warehouseName,'') AS warehouseName,
    i.sellingPrice,i.purchasePrice,i.saleChannel,i.saleOrderNo,i.soldDate,
    (SELECT a.afterSaleNo FROM after_sale_records a WHERE a.inventoryId=i.id AND a.deleted=0
      AND a.status IN ('created','received','processing') LIMIT 1) AS activeNo
  FROM positions i LEFT JOIN warehouses w ON w.id=i.warehouseId`;

// Old orders may only have an embedded line. Prefer the normalized row for that
// delivery, and keep a ticket tied to the same sale if the device is sold again.
function deliveries(ids: string[], saleId = "") {
  if (!ids.length) return new Map<string, Source>();
  const args = { ids: JSON.stringify(ids), saleId };
  const rows = db.prepare<typeof args, Source & { inventoryId: string }>(`
    WITH wanted AS (SELECT value AS id FROM json_each(@ids)),
    orders AS (SELECT rowid AS seq,* FROM sales_records WHERE deleted=0 AND (@saleId='' OR id=@saleId)),
    deliveries AS (
      SELECT m.inventoryId,CASE WHEN m.referenceType='after_sale' THEN a.salesRecordId ELSE m.referenceId END AS salesRecordId,
        ROW_NUMBER() OVER (PARTITION BY m.inventoryId ORDER BY m.rowid DESC) AS recent
      FROM inventory_movements m LEFT JOIN after_sale_records a ON m.referenceType='after_sale' AND a.id=m.referenceId
      WHERE m.inventoryId IN wanted AND m.movementType IN ('sale','exchange_out','rental_buyout')
    ), lines AS (
      SELECT l.inventoryId,l.salesRecordId,l.sn,l.sellingPrice,l.purchasePrice,l.warehouseId,l.createdAt,1 AS canonical,l.rowid AS seq
      FROM sales_record_items l WHERE l.inventoryId IN wanted AND (@saleId='' OR l.salesRecordId=@saleId)
      UNION ALL
      SELECT COALESCE(j.value->>'inventoryId',j.value->>'id'),o.id,j.value->>'sn',j.value->>'sellingPrice',j.value->>'purchasePrice',
        j.value->>'warehouseId',o.createdAt,0,o.seq
      FROM orders o JOIN json_each(CASE WHEN json_valid(o.items) THEN o.items ELSE '[]' END) j
      WHERE j.type='object' AND COALESCE(j.value->>'inventoryId',j.value->>'id') IN wanted
    ), ranked AS (
      SELECT l.inventoryId,l.salesRecordId,o.recordNo,o.saleOrderNo,o.saleChannel,o.saleDate,l.sellingPrice,l.purchasePrice,
        l.warehouseId,l.sn,COALESCE(NULLIF(o.status,''),'completed') AS status,
        row_number() OVER (PARTITION BY l.inventoryId ORDER BY d.recent=1 DESC,datetime(l.createdAt) DESC,o.seq DESC,l.canonical DESC,l.seq DESC) AS rn
      FROM lines l JOIN orders o ON o.id=l.salesRecordId
      LEFT JOIN deliveries d ON d.inventoryId=l.inventoryId AND d.salesRecordId=l.salesRecordId AND d.recent=1
      WHERE @saleId<>'' OR COALESCE(NULLIF(o.status,''),'completed')='completed'
    ) SELECT * FROM ranked WHERE rn=1`).all(args);
  return new Map(rows.map(row => [row.inventoryId, row]));
}

function mapped(row: Sold, original?: Source) {
  const { inventoryId, sn, itemNumber, warehouseId, warehouseName } = row;
  const salesRecordId = original?.salesRecordId ?? null;
  const sellingPrice = original?.sellingPrice ?? row.sellingPrice;
  const mismatch = original && (original.status !== "completed" || original.sn && original.sn !== sn
    || original.warehouseId && original.warehouseId !== warehouseId);
  const source = {
    inventoryId, sn, itemNumber, ...describe(row), warehouseId, warehouseName, salesRecordId, sellingPrice,
    purchasePrice: original?.purchasePrice ?? row.purchasePrice, saleChannel: original?.saleChannel ?? row.saleChannel,
    recordNo: original?.recordNo ?? "", saleOrderNo: original?.saleOrderNo ?? row.saleOrderNo,
    saleDate: original?.saleDate ?? row.soldDate,
  };
  const warning = mismatch ? "设备与原销售单不符，请核对履历" : typeof sellingPrice !== "number" || !Number.isFinite(sellingPrice) || sellingPrice < 0
    ? "缺少有效的原销售价格" : "";
  const blocked = row.activeNo ? `已有在办工单 ${row.activeNo}` : row.place !== "sold" ? "设备当前并非已售" : warning;
  return { ...source, warning, blocked, revision: revisionOf(source) };
}

export function saleSource(id: string, saleId = "") {
  const row = db.prepare<[string], Sold>(`${stock} WHERE i.id=?`).get(id);
  if (!row) conflict("原设备已不存在，请核对库存记录");
  const original = deliveries([id], saleId).get(id);
  const source = mapped(row, original);
  if (saleId && !original) return { ...source, warning: "关联销售单缺少原机明细，请核查原单" };
  return source;
}

export function soldMachines(params: URLSearchParams) {
  const id = text(params.get("inventoryId"));
  const term = text(params.get("search") || params.get("sn")).toLowerCase();
  const scope = `WHERE (@id<>'' AND i.id=@id) OR (@id='' AND i.status='sold' AND (@term='' OR
    instr(lower(concat_ws(' ',i.sn,i.itemNumber,i.saleOrderNo,i.brand,i.model,i.year,i.saleChannel)),@term)>0
    OR i.id IN (SELECT l.inventoryId FROM sales_record_items l JOIN sales_records s ON s.id=l.salesRecordId
      WHERE s.deleted=0 AND s.status='completed' AND instr(lower(concat_ws(' ',s.recordNo,s.saleOrderNo,s.saleChannel)),@term)>0)
    OR i.id IN (SELECT COALESCE(j.value->>'inventoryId',j.value->>'id') FROM sales_records s JOIN json_each(CASE WHEN json_valid(s.items) THEN s.items ELSE '[]' END) j
      WHERE s.deleted=0 AND s.status='completed' AND j.type='object' AND instr(lower(concat_ws(' ',s.recordNo,s.saleOrderNo,s.saleChannel)),@term)>0)))`;
  const args = { id, term };
  const total = db.prepare<typeof args, number>(`SELECT COUNT(*) FROM (${stock} ${scope})`).pluck().get(args)!;
  const pagination = pageOf(total, params, 10);
  const bind = { ...args, limit: pagination.pageSize, offset: (pagination.page - 1) * pagination.pageSize };
  const rows = db.prepare<typeof bind, Sold>(`${stock} ${scope}
    ORDER BY lower(i.sn)=@term DESC,lower(i.itemNumber)=@term DESC,i.soldDate DESC,i.createdAt DESC,i.id LIMIT @limit OFFSET @offset`).all(bind);
  const sources = deliveries(rows.map(row => row.inventoryId));
  return { items: rows.map(row => mapped(row, sources.get(row.inventoryId))), ...pagination };
}

export type SaleSource = ReturnType<typeof saleSource>;
export type SoldMachines = ReturnType<typeof soldMachines>;
