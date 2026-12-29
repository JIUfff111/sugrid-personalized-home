import { missing } from "@/lib/trade";

export type Row = Record<string, string | number | null>;
export type Reference = { label: string; count: number; blocks: boolean };
export type Resource = {
  key: string;
  label: string;
  group: string;
  fields: string[];
  columns: string[];
  searchFields: string[];
  writable: string[];
  required: string[];
  unique: string[];
  dateField: string;
  creatable: boolean;
  deletable: boolean;
  importable: boolean;
};

type Rules = {
  writable?: string;
  create?: string;
  unique?: string;
  deletable?: boolean;
  importable?: boolean;
  date?: string;
  search?: string;
};

function words(names = "") {
  return names.trim().split(/\s+/).filter(Boolean);
}

// Only this catalog supplies SQL identifiers. The first four fields form the
// operator's summary. Details and exports use the entire explicit projection.
function resource(group: string, key: string, label: string, summary: string, details: string, rules: Rules = {}): Resource {
  const columns = words(summary);
  const fields = [...new Set(["id", ...columns, ...words(details)])];
  return {
    key, group, label, fields, columns, writable: words(rules.writable), required: words(rules.create),
    searchFields: [...new Set(["id", ...columns, ...words(rules.search)])], unique: words(rules.unique),
    dateField: rules.date ?? "createdAt", creatable: rules.create !== undefined,
    deletable: rules.deletable ?? false, importable: rules.importable ?? true,
  };
}

const stamps = "createdBy createdAt updatedAt";
const sku = "cpuOptions ramOptions gpuOptions storageOptions screenOptions colorOptions";
const identity = "productType brand model year";
const machine = "productType brand model year cpu ram gpu storage screen touchScreen color sn itemNumber purchasePrice skuRemark remark manualSkuId deleted createdAt";
const memo = { writable: "remark" };
const directories = "基础资料";
const trade = "采购与库存";
const rental = "租赁与结算";
const sales = "销售与售后";
const system = "账号与系统";

// Parents precede their dependants for multi-resource imports, regardless of
// the order in which a JSON producer serialised the file.
export const resources = [
  resource(system, "users", "用户资料", "username realName role status",
    "isSystemAccount canViewInventory canEditInventory createdAt updatedAt deletedAt deletedBy",
    { create: "username role status", writable: "realName role status canViewInventory canEditInventory", unique: "username", deletable: true }),
  resource(directories, "warehouses", "仓库", "name code address status",
    `warehouseName warehouseCode remark isDefault ${stamps}`,
    { create: "name code status", writable: "name address remark status", unique: "code name", search: "warehouseName" }),
  resource(system, "user_warehouses", "仓库权限", "userId warehouseId createdAt createdBy", "",
    { create: "userId warehouseId", writable: "userId warehouseId", deletable: true }),
  resource(directories, "suppliers", "供应商", "supplierName contactPerson contactPhone status", `address remark deleted ${stamps}`,
    { create: "supplierName status", writable: "supplierName contactPerson contactPhone address remark status", unique: "supplierName", deletable: true }),
  resource(directories, "sales_channels", "销售渠道", "channelName channelType usageCount status", `contactInfo remark deleted ${stamps}`,
    { create: "channelName status", writable: "channelName channelType contactInfo remark status", unique: "channelName", deletable: true }),
  resource(directories, "skus", "内置 SKU", "model brand productType year", `${sku} priceMin priceMax deleted ${stamps}`,
    { create: "productType brand model", writable: `${identity} ${sku} priceMin priceMax`, date: "updatedAt", deletable: true }),
  resource(directories, "manual_skus", "手工 SKU", "model brand productType year", `${sku} isActive deleted updatedBy ${stamps}`,
    { create: "productType brand model", writable: `${identity} ${sku} isActive`, date: "updatedAt", deletable: true }),
  resource(directories, "inventory_status_definitions", "库存状态定义", "name color allowStockOperations isActive", `updatedBy ${stamps}`,
    { create: "name color", writable: "name color allowStockOperations isActive", unique: "name" }),
  resource(directories, "label_templates", "标签模板", "templateName width height orientation", `templateType fields isDefault deleted ${stamps}`,
    { create: "templateName templateType width height orientation fields", writable: "templateName templateType width height orientation fields isDefault",
      unique: "templateName", search: "templateType", deletable: true }),
  resource(trade, "purchase_orders", "采购单", "purchaseNo supplierName totalQuantity purchaseDate",
    `supplierOrderNo warehouseId supplierId purchasedBy totalAmount isInbounded remark deleted revision ${stamps}`,
    { writable: "supplierOrderNo remark", unique: "purchaseNo", date: "purchaseDate", search: "supplierOrderNo remark", deletable: true }),
  resource(trade, "purchase_items", "采购明细", "sn itemNumber model purchasePrice", `purchaseOrderId skuId recordedBy linePosition ${machine}`,
    { writable: "remark skuRemark", search: "brand color purchaseOrderId" }),
  resource(trade, "inventory", "库存机器", "sn itemNumber model status",
    `${machine} purchaseOrderId purchaseItemId warehouseId supplierId supplierName inboundDate soldDate sellingPrice saleChannel
    saleOrderNo profit rentalRecordId currentStatusRecordId updatedAt deletedAt deletedBy deletionReason`,
    { writable: "remark skuRemark", unique: "sn purchaseItemId", date: "inboundDate",
      search: "productType brand year cpu ram gpu storage screen color supplierName saleOrderNo remark skuRemark" }),
  resource(trade, "inventory_status_records", "库存状态记录", "inventoryId location responsiblePerson createdAt",
    `definitionId definitionSnapshot reason locationType allowSales allowRentals allowTransfers allowSupplierReturns expectedReturnDate
    remark warehouseId createdBy closedAt closedBy resultNote closingReferenceType closingReferenceId`,
    { writable: "remark resultNote", search: "reason" }),
  resource(trade, "transfers", "调拨单", "transferNo sourceWarehouseId targetWarehouseId status",
    `remark approvedBy approvedAt completedAt ${stamps}`, { ...memo, unique: "transferNo" }),
  resource(trade, "transfer_items", "调拨明细", "sn transferId status updatedAt", "inventoryId remark createdAt", { ...memo, search: "inventoryId" }),
  resource(trade, "return_orders", "供应商退货", "returnNo supplierName refundAmount status",
    `items purchaseOrderId purchaseOrderNo supplierId returnReason returnDescription completedAt deleted ${stamps}`,
    { writable: "returnDescription", unique: "returnNo", search: "purchaseOrderNo returnReason" }),
  resource(sales, "sales_records", "销售记录", "recordNo saleOrderNo saleChannel saleDate",
    `items totalQuantity totalCost totalAmount totalProfit remark deleted createdBy createdAt trackingNo status cancelledAt cancelledBy cancelReason
    transactionType buyoutBuyerName buyoutSource depositRefundAmount depositAppliedAmount depositRetainedAmount settlementAdjustment settlementNote`,
    { ...memo, unique: "recordNo", date: "saleDate", search: "trackingNo status transactionType buyoutBuyerName buyoutSource" }),
  resource(sales, "after_sale_records", "售后记录", "afterSaleNo sn resolutionType status",
    `inventoryId salesRecordId saleOrderNo customerName customerPhone issueType issueDescription replacementInventoryId reservedReplacementId
    reservedReplacementSn shippedReplacementTrackingNo refundAmount resolutionNote resolvedAt deleted receivedAt receivedBy receivedCondition
    receivedNote returnTrackingNo processingAt processingBy processingNote ${stamps}`,
    { writable: "resolutionNote", unique: "afterSaleNo", search: "returnTrackingNo shippedReplacementTrackingNo reservedReplacementSn saleOrderNo customerName customerPhone issueType" }),
  resource(sales, "sales_record_items", "销售明细", "sn itemType sellingPrice profit",
    "salesRecordId saleRecordId inventoryId purchasePrice warehouseId snapshot afterSaleId originalInventoryId remark createdAt",
    { ...memo, search: "salesRecordId inventoryId" }),
  resource(sales, "after_sale_stock", "售后暂存", "inventoryId stockStatus condition receivedAt",
    "afterSaleId afterSaleRecordId receivedBy note createdAt updatedAt", { writable: "condition note", unique: "afterSaleId", date: "receivedAt", search: "afterSaleId" }),
  resource(sales, "return_receipts", "退货入库凭证", "receiptNo sn status receivedAt",
    "returnOrderId returnId inventoryId receivedBy condition note createdAt salesRecordId warehouseId purchasePrice reason snapshot",
    { writable: "condition note", unique: "receiptNo", date: "receivedAt", search: "inventoryId reason" }),
  resource(rental, "rental_orders", "租赁主单", "rentalNo customerName rentalStartDate rentalEndDate",
    `customerPhone customerAddress handlerUserId handlerName salespersonName sourceType platformName platformOrderNo rentalType remark ${stamps}`,
    { ...memo, unique: "rentalNo", date: "rentalStartDate", search: "customerPhone handlerName salespersonName platformName platformOrderNo" }),
  resource(rental, "rental_records", "租赁记录", "rentalNo sn customerName status",
    `rentalOrderId inventoryId brand model config purchasePrice customerPhone customerAddress rentalStartDate rentalEndDate rentalType
    rentalUnitPrice rentalDuration rentalTotalPrice deposit returnDate returnType sellingPrice priceDifference saleChannel saleOrderNo salesRecordId remark deleted ${stamps}`,
    { ...memo, unique: "rentalNo", date: "rentalStartDate", search: "brand model customerPhone" }),
  resource(rental, "rental_renewals", "续租条款记录", "rentalRecordId previousEndDate newEndDate totalAmount",
    `batchId rentalOrderId periodStartDate billingUnit duration priceMode unitPrice depositBefore depositDelta depositAfter depositChangeReason note actorId createdAt`,
    { search: "batchId rentalOrderId periodStartDate note" }),
  resource(rental, "rental_events", "租赁操作历史", "rentalRecordId eventType note createdAt",
    "rentalOrderId beforeData afterData actorId", { search: "rentalOrderId actorId" }),
  resource(rental, "rental_order_settlements", "租赁收款约定", "id paymentPlan collectionDate updatedAt", "createdAt updatedBy"),
  resource(rental, "rental_settlement_entries", "租赁结算流水", "rentalOrderId kind amountCents occurredOn",
    "note depositRefundedCents depositRetainedCents depositAppliedCents reversesEntryId operationId requestData details actorId createdAt",
    { search: "note operationId", date: "occurredOn" }),
  resource(trade, "inventory_movements", "机器生命周期", "sn movementType note createdAt",
    "inventoryId warehouseId fromWarehouseId toWarehouseId quantity statusFrom statusTo referenceType referenceId actorId snapshot",
    { search: "inventoryId referenceType referenceId actorId" }),
  resource(system, "login_events", "登录记录", "username result browser createdAt", "userId os", { search: "userId os", importable: false }),
  resource(system, "data_management_audit", "数据操作记录", "action resource recordCount createdAt",
    "actorId recordId fileName fileSha256 summary", { search: "actorId recordId fileName", importable: false }),
];

export function resourceFor(key: string) {
  const result = resources.find(entry => entry.key === key);
  if (!result) missing("数据资源不存在");
  return result;
}
