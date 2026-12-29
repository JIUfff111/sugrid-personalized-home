import { activityTime } from "../business-time";
import type { Resource, Row } from "@/modules/data-management/resources";

export const endpoint = "/api/data-management/";
export type Warehouse = { id: string; name: string; status: string };
export type Catalog = { resources: Resource[]; warehouses: Warehouse[] };

export const labels: Record<string, string> = {
  id: "记录 ID", username: "账号", realName: "姓名", role: "角色", status: "状态", isSystemAccount: "内置账号",
  canViewInventory: "查看库存", canEditInventory: "编辑库存", userId: "用户 ID", warehouseId: "仓库", name: "名称", code: "编码",
  address: "地址", remark: "备注", isDefault: "设为默认", supplierName: "供应商", contactPhone: "联系电话", contactPerson: "联系人",
  channelName: "渠道名称", channelType: "渠道类型", contactInfo: "联系方式", usageCount: "使用次数", productType: "产品类型",
  brand: "品牌", model: "型号", year: "年份", priceMin: "参考最低价", priceMax: "参考最高价", isActive: "启用状态", color: "颜色",
  cpu: "处理器", ram: "内存", gpu: "显卡", storage: "存储", screen: "屏幕", touchScreen: "触屏", allowStockOperations: "默认开放业务",
  templateName: "模板名称", templateType: "模板类型", width: "宽度 (mm)", height: "高度 (mm)", orientation: "方向", fields: "模板字段 (JSON)",
  purchaseNo: "采购单号", supplierOrderNo: "供应商单号", purchasedBy: "采购人", totalQuantity: "数量", purchaseDate: "采购日期",
  isInbounded: "入库状态", sn: "序列号 SN", itemNumber: "设备编号", purchasePrice: "采购价", skuRemark: "规格备注", inboundDate: "首次入库",
  inventoryId: "库存 ID", location: "存放地点", responsiblePerson: "保管方", resultNote: "处理结果", reason: "原因", note: "说明",
  transferNo: "调拨单号", transferId: "调拨 ID", sourceWarehouseId: "调出仓", targetWarehouseId: "接收仓", returnNo: "退供单号",
  refundAmount: "退款金额", returnReason: "退供原因", returnDescription: "退供说明", recordNo: "销售记录号", saleOrderNo: "销售订单号",
  saleChannel: "销售渠道", saleDate: "销售日期", afterSaleNo: "售后单号", resolutionType: "处理方式", resolutionNote: "处理说明",
  itemType: "业务类型", sellingPrice: "售价", profit: "毛利", stockStatus: "暂存状态", condition: "核验状况", receivedAt: "签收时间",
  receiptNo: "凭证编号", rentalNo: "租赁单号", customerName: "客户姓名", customerPhone: "客户电话", customerAddress: "客户地址",
  rentalStartDate: "起租日期", rentalEndDate: "到期日期", rentalRecordId: "租赁记录 ID", previousEndDate: "原到期日", newEndDate: "新到期日",
  totalAmount: "总金额", eventType: "事件类型", paymentPlan: "收款约定", collectionDate: "约定收款日", rentalOrderId: "租单 ID",
  kind: "结算类型", amountCents: "金额（元）", occurredOn: "发生日期", movementType: "流转类型", result: "结果", browser: "浏览器",
  action: "操作", resource: "数据资源", recordCount: "记录数", actorId: "操作人 ID", createdAt: "创建时间", updatedAt: "更新时间",
  createdBy: "创建人 ID", updatedBy: "更新人 ID", deleted: "已删除", deletedAt: "删除时间", summary: "摘要", fileName: "文件名",
  purchaseOrderId: "采购单 ID", supplierId: "供应商 ID", purchaseItemId: "采购明细 ID", revision: "版本", items: "明细", trackingNo: "物流单号",
};

const names: Record<string, string> = {
  active: "已启用", inactive: "已停用", disabled: "已停用", pending: "待审核", rejected: "已驳回", deleted: "已删除", admin: "管理员",
  warehouse_manager: "分仓管", viewer: "普通用户", portrait: "纵向", landscape: "横向", in_stock: "在库", sold: "已售", renting: "出租中",
  after_sale: "售后中", in_transit: "在途", returning: "退供中", returned: "已归还", purchased: "已买断", approved: "已批准",
  created: "待签收", received: "已签收", processing: "处理中", completed: "已完成", cancelled: "已取消", resolved: "已办结",
  stored: "暂存中", released: "已交还", restocked: "已上架", sale: "销售", repair: "维修", exchange: "换货", customer_return: "客户退货",
  prepaid: "预付", postpaid: "后结", payment: "收款", refund: "退款", reversal: "冲正", deposit: "押金", adjustment: "租金调整", terms: "收款约定",
  import: "导入", export: "导出", create: "新增", update: "修改", delete: "删除", success: "成功", failed: "失败", purchase_in: "采购入库",
};
const translated = new Set(["status", "stockStatus", "orientation", "role", "kind", "action", "result", "resolutionType", "paymentPlan", "movementType", "itemType"]);
const money = new Set(["purchasePrice", "sellingPrice", "profit", "totalAmount", "refundAmount", "totalProfit", "totalCost", "deposit"]);

export function fieldName(key: string): string {
  if (key.endsWith("Options")) return `${fieldName(key.slice(0, -7))}选项`;
  return labels[key] ?? key;
}

export function display(key: string, value: Row[string], catalog: Catalog, resource: Resource) {
  if (value == null || value === "") return "—";
  const text = String(value);
  if (key.endsWith("At") && /(Z|[+-]\d\d:\d\d)$/.test(text)) return activityTime(text);
  if (key === "warehouseId" || key.endsWith("WarehouseId")) return catalog.warehouses.find(row => row.id === text)?.name ?? text;
  if (key === "resource") return catalog.resources.find(row => row.key === text)?.label ?? (text === "all" ? "全部资源" : text);
  if (key === "isInbounded") return text === "1" ? "已入库" : "待入库";
  if (key === "isActive") return text === "1" ? "已启用" : "已停用";
  if (/^(is[A-Z]|can[A-Z]|allow[A-Z]|deleted$|touchScreen$)/.test(key)) return text === "1" ? "是" : "否";
  if (key === "status" && value === "returned" && resource.key !== "rental_records") return "已退供";
  if (key === "amountCents" || money.has(key)) return `¥${(Number(value) / (key === "amountCents" ? 100 : 1)).toFixed(2)}`;
  return translated.has(key) && Object.hasOwn(names, text) ? names[text] : text;
}

export function choices(resource: Resource, key: string) {
  if (key === "status") {
    if (resource.key === "users") return ["pending", "active", "disabled", "rejected"];
    return ["active", resource.key === "warehouses" ? "disabled" : "inactive"];
  }
  if (key === "role") return ["warehouse_manager", "viewer", "admin"];
  if (key === "orientation") return ["landscape", "portrait"];
  if (key === "productType") return ["笔记本电脑", "平板电脑", "手机", "显卡"];
  if (/^(can[A-Z]|allow[A-Z]|is[A-Z])/.test(key)) return ["1", "0"];
  return [];
}
