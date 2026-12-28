import db from "@/lib/db";
import { describe, displayTime, invalid, missing, object, pageOf, parse, text } from "@/lib/trade";
import { searchStock } from "@/modules/inventory/candidates";
import { warehouses } from "@/modules/sales/records";

type Order = {
  id: string; returnNo: string; items: string; purchaseOrderId: string; purchaseOrderNo: string;
  supplierId: string; supplierName: string; returnReason: string; returnDescription: string | null;
  refundAmount: number; status: string; createdAt: string; completedAt: string | null; actor: string;
};

const source = `SELECT o.*, COALESCE(NULLIF(u.realName,''), u.username, '') AS actor
  FROM return_orders o LEFT JOIN users u ON u.id=o.createdBy WHERE o.deleted=0`;

function serialize(row: Order) {
  const raw = parse(row.items);
  // The earliest orders only stored the purchase reference on the header.
  const items = Array.isArray(raw) ? raw.map(value => {
    const item = object(value) ? value : {};
    return {
      inventoryId: text(item.inventoryId), sn: text(item.sn), itemNumber: text(item.itemNumber), ...describe(item),
      purchaseOrderId: text(item.purchaseOrderId) || row.purchaseOrderId,
      purchaseOrderNo: text(item.purchaseOrderNo) || row.purchaseOrderNo,
      warehouseName: text(item.warehouseName), warehouseId: text(item.warehouseId),
      purchasePrice: typeof item.purchasePrice === "number" ? item.purchasePrice : null,
    };
  }) : [];
  return {
    id: row.id, returnNo: row.returnNo, supplierId: row.supplierId, supplierName: row.supplierName,
    returnReason: row.returnReason, returnDescription: row.returnDescription, refundAmount: row.refundAmount,
    status: row.status, createdAt: displayTime(row.createdAt), completedAt: displayTime(row.completedAt), actor: row.actor,
    itemCount: items.length, items,
  };
}

export function returnById(id: string) {
  const row = db.prepare<[string], Order>(`${source} AND o.id=?`).get(id);
  if (!row) missing("退货单不存在或已删除");
  return serialize(row);
}

function list(params: URLSearchParams) {
  const status = text(params.get("status"));
  if (status && !["returning", "completed"].includes(status)) invalid("退货进度无效");
  const args = { status, term: text(params.get("search")).toLowerCase() };
  const base = `${source} AND (@status='' OR o.status=@status) AND (@term='' OR
    instr(lower(concat_ws(' ',o.returnNo,o.purchaseOrderNo,o.supplierName,o.returnReason,o.returnDescription,o.items)),@term)>0)`;
  const total = db.prepare<typeof args, number>(`SELECT count(*) FROM (${base})`).pluck().get(args)!;
  const pagination = pageOf(total, params);
  const bind = { ...args, limit: pagination.pageSize, offset: (pagination.page - 1) * pagination.pageSize };
  const orders = db.prepare<typeof bind, Order>(`${base} ORDER BY datetime(o.createdAt) DESC,o.rowid DESC LIMIT @limit OFFSET @offset`).all(bind);
  const items = orders.map(row => {
    const result = serialize(row);
    return { ...result, items: undefined };
  });
  return { items, ...pagination };
}

function sources() {
  const suppliers = db.prepare<[], { id: string; name: string }>(`SELECT i.supplierId AS id,
    COALESCE(NULLIF(s.supplierName,''), MAX(i.supplierName)) AS name
    FROM inventory i JOIN suppliers s ON s.id=i.supplierId WHERE i.deleted=0 AND i.status IN ('in_stock','custom')
    GROUP BY i.supplierId ORDER BY name,i.supplierId`).all();
  return { suppliers, warehouses: warehouses(true) };
}

export function readReturns(params: URLSearchParams) {
  return db.transaction(() => {
    const id = text(params.get("id"));
    if (id) return returnById(id);
    if (params.get("lookup") === "1") return searchStock(params, "supplierReturn");
    if (params.get("resource") === "sources") return sources();
    return list(params);
  })();
}

export type ReturnOrder = ReturnType<typeof returnById>;
export type ReturnList = ReturnType<typeof list>;
export type ReturnSources = ReturnType<typeof sources>;
