import db from "@/lib/db";
import { object, parse } from "@/lib/trade";
import { resourceFor, type Reference, type Resource, type Row } from "./resources";

// Snapshot-only references and aliases are included alongside foreign keys.
const related: Record<string, [string, string, string?][]> = {
  users: [["user_warehouses", "userId"], ["purchase_orders", "purchasedBy"], ["rental_orders", "handlerUserId"]],
  suppliers: [["purchase_orders", "supplierId"], ["inventory", "supplierId"], ["return_orders", "supplierId"]],
  warehouses: [["inventory", "warehouseId"], ["user_warehouses", "warehouseId"], ["purchase_orders", "warehouseId"],
    ["transfers", "sourceWarehouseId", "调出记录"], ["transfers", "targetWarehouseId", "调入记录"]],
  skus: [["purchase_items", "skuId"]],
  manual_skus: [["purchase_items", "manualSkuId"], ["inventory", "manualSkuId"]],
  purchase_orders: [["purchase_items", "purchaseOrderId"], ["inventory", "purchaseOrderId"], ["return_orders", "purchaseOrderId"]],
  purchase_items: [["inventory", "purchaseItemId"]],
  inventory: [["sales_record_items", "inventoryId"], ["inventory_movements", "inventoryId"], ["rental_records", "inventoryId"],
    ["after_sale_records", "inventoryId"], ["after_sale_records", "reservedReplacementId", "换货预留"], ["transfer_items", "inventoryId"],
    ["inventory_status_records", "inventoryId"], ["return_receipts", "inventoryId"]],
  sales_records: [["sales_record_items", "salesRecordId"], ["rental_records", "salesRecordId"], ["after_sale_records", "salesRecordId"], ["return_receipts", "salesRecordId"]],
  rental_records: [["rental_renewals", "rentalRecordId"], ["rental_events", "rentalRecordId"]],
  rental_orders: [["rental_records", "rentalOrderId"], ["rental_order_settlements", "id"], ["rental_settlement_entries", "rentalOrderId"]],
  after_sale_records: [["after_sale_stock", "afterSaleId"], ["sales_record_items", "afterSaleId"]],
  return_orders: [["return_receipts", "returnOrderId"], ["return_receipts", "returnId", "历史退货凭证"]],
  transfers: [["transfer_items", "transferId"]],
  inventory_status_definitions: [["inventory_status_records", "definitionId"]],
};

export function references(resource: Resource, row: Row) {
  const result: Reference[] = [];
  const key = resource.key;
  for (const [table, column, label] of related[key] ?? []) {
    const lines = key === "purchase_orders" && table === "purchase_items";
    const count = Number(db.prepare(`SELECT COUNT(*) FROM ${table} WHERE ${column}=? ${lines ? "AND deleted=0" : ""}`).pluck().get(row.id));
    if (count) result.push({ label: label ?? resourceFor(table).label, count, blocks: !lines && key !== "users" });
  }
  if (key === "purchase_orders") {
    // A mixed return retains just one purchase in its legacy header.
    const snapshots = db.prepare("SELECT items FROM return_orders WHERE purchaseOrderId<>?").pluck().iterate(row.id);
    let count = 0;
    for (const raw of snapshots) {
      const items = parse(raw);
      if (Array.isArray(items) && items.some(item => object(item) && item.purchaseOrderId === row.id)) count++;
    }
    if (count) result.push({ label: "供应商退货明细", count, blocks: true });
  }
  if (key === "sales_channels") {
    const count = Number(db.prepare("SELECT COUNT(*) FROM sales_records WHERE saleChannel=?").pluck().get(row.channelName));
    if (count) result.push({ label: "销售记录", count, blocks: true });
  }
  return result;
}

export function deletionBlock(resource: Resource, row: Row, links: Reference[]) {
  if (!resource.deletable) return "请通过对应业务流程处理此记录";
  if (row.deleted || row.status === "deleted") return "此记录已删除";
  if (row.isSystemAccount) return "内置系统管理员受保护";
  if (row.isDefault) return "请先设置其他默认模板";
  if (row.isInbounded) return "已入库采购单须保留原始记录";
  if (resource.key === "user_warehouses" && db.prepare(`SELECT 1 FROM users u WHERE u.id=? AND u.status='active'
    AND u.role='warehouse_manager' AND NOT EXISTS (SELECT 1 FROM user_warehouses a JOIN warehouses w ON w.id=a.warehouseId
    WHERE a.userId=u.id AND a.id<>? AND w.status='active')`).get(row.userId, row.id)) return "启用的分仓管须保留至少一个启用仓库";
  const blocked = links.filter(item => item.blocks);
  return blocked.length ? "存在关联数据，无法删除。" + blocked.map(item => `${item.label} ${item.count} 条`).join("、") : "";
}
