export type SalesChannel = {
  id: string; channelName: string; channelType: string; contactInfo: string; remark: string;
  status: "active" | "inactive"; updatedAt: string; usageCount: number;
};

type Page<T> = { items: T[]; page: number; pageSize: number; total: number; totalPages: number };
export type SalesChannels = Page<SalesChannel>;
export type SaleWarehouse = { id: string; name: string; code: string; status: string };

export type SaleDevice = {
  id: string; sn: string; itemNumber: string; product: string; config: string;
  warehouseId: string; warehouseName: string; ram: string; storage: string;
  supplierId?: string; supplierName?: string; purchaseOrderId?: string; purchaseOrderNo?: string;
  productType: string; brand: string; model: string; customStatusName: string; purchasePrice: number;
};

export type SaleDesk = {
  items: SaleDevice[]; rejected: { value: string; reason: string }[]; duplicates: number;
  channels: SalesChannel[]; records: SalesOrder[]; total: number; page: number; pageSize: number;
  warehouses: SaleWarehouse[];
};

export type SaleInput = {
  operationId: string; saleChannelId: string; expectedChannelName?: string;
  saleOrderNo: string; saleDate: string; trackingNo?: string; remark?: string;
  items: {
    inventoryId: string; sellingPrice: number; remark?: string; expectedSn: string; expectedWarehouseId: string;
    expectedPurchasePrice: number; expectedRam: string; expectedStorage: string; assetChange?: { ram?: string; storage?: string };
  }[];
};

export type SaleReceipt = {
  id: string; recordNo: string; saleOrderNo: string; status: "completed" | "cancelled";
  // Earlier persisted receipts replay verbatim without the channel snapshot.
  saleChannel?: string;
  totalQuantity: number; totalAmount: number; totalCost: number; totalProfit: number;
};

type SaleHeader = {
  recordNo: string; saleOrderNo: string; saleDate: string; saleChannel: string; trackingNo: string;
  status: SaleReceipt["status"]; transactionType: "regular" | "rental_buyout"; buyoutBuyerName: string; buyoutSource: string;
  actorName: string; remark: string;
};

type Hardware = { ram: string; storage: string };
export type SalesMachine = SaleHeader & {
  id: string; recordId: string; inventoryId: string; sn: string; itemNumber: string; product: string; config: string;
  warehouseId: string; warehouseName: string; itemType: "sale" | "exchange"; afterSaleId: string;
  originalInventoryId: string; outboundAt: string; purchasePrice: number; sellingPrice: number; profit: number;
  assetChange?: { before: Hardware; after: Hardware };
};

export type SalesSummary = {
  amount: number; quantity: number; cost: number; profit: number; orders: number; exchangeQuantity: number;
};
export type SalesOrder = SaleHeader & Omit<SalesSummary, "orders"> & {
  id: string; cancelReason: string; cancelledAt: string; items: SalesMachine[];
};

type Group = SalesSummary & { name: string };
type Report = {
  summary: SalesSummary; byDate: Group[]; byChannel: Group[]; channels: string[]; warehouses: SaleWarehouse[];
};
export type SalesRecords = Page<SalesMachine | SalesOrder> & Report;

export type SalesDetail = {
  order: SalesOrder; cancelBlocked: string;
  afterSales: { id: string; afterSaleNo: string; sn: string; replacementSn: string; status: string; resolutionType: string }[];
  movements: {
    id: string; inventoryId: string; sn: string; movementType: string; createdAt: string; actorName: string; note: string;
    fromWarehouseName: string; toWarehouseName: string;
  }[];
};
