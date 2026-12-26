import { entryHref, purchaseOrders, type EntryKey } from "../original-home/home-entries";
import { inventoryTotal, stockCost, warehouseOptions } from "../original-home/inventory-totals";

type RecordKey = Exclude<EntryKey, "inventory" | "history" | "devices" | "purchase" | "sale">;
type RecordRow = {
  title: string;
  note: string;
  value: string;
  status: string;
  href?: string;
};
type Register = { headers: [string, string, string]; rows: RecordRow[] };

export const channels = ["门店零售", "企业采购", "线上商城"];

const warehouses = warehouseOptions.map(name => ({
  title: name,
  note: "在库设备",
  value: `${inventoryTotal(name)} 台`,
  status: `¥${stockCost[name]}`,
  href: entryHref("inventory", { warehouseId: name }),
}));

const orders = purchaseOrders.map(order => ({
  title: order.supplier,
  note: `${order.number} · ${order.date}`,
  value: `${order.quantity} 台 · ¥${order.amount}`,
  status: "待入库",
  href: entryHref("pending", { orderNumber: order.number }),
}));

// Static samples for the entry surfaces. The inventory app owns business operations.
export const registers: Record<RecordKey, Register> = {
  orders: { headers: ["供应商 / 采购单", "采购数量与金额", "入库状态"], rows: [
    ...orders,
    { title: "远景数码", note: "CG-1218-02 · 2026-12-18", value: "12 台 · ¥65,200", status: "已入库" },
  ] },
  pending: { headers: ["供应商 / 采购单", "采购数量与金额", "入库状态"], rows: orders },
  analysis: { headers: ["仓库", "在库数量", "在库采购成本"], rows: warehouses },
  transfer: { headers: ["调出仓 → 调入仓", "调拨数量", "调拨状态"], rows: [
    { title: "上海一号仓 → 苏州二号仓", note: "DB-1226-01 · 2026-12-26", value: "6 台", status: "待审批" },
    { title: "杭州三号仓 → 上海一号仓", note: "DB-1225-06 · 2026-12-25", value: "3 台", status: "待签收" },
    { title: "上海一号仓 → 苏州二号仓", note: "DB-1224-01 · 2026-12-24", value: "1 台", status: "已签收", href: entryHref("history", { inventoryId: "SC-1125" }) },
  ] },
  returns: { headers: ["供应商 / 退货单", "退货数量", "退货状态"], rows: [
    { title: "云海电子", note: "TG-1225-03 · 2026-12-25", value: "2 台", status: "退供中" },
    { title: "远景数码", note: "TG-1223-02 · 2026-12-23", value: "1 台", status: "退供中" },
  ] },
  records: { headers: ["销售订单 / 日期", "销售渠道", "成交金额"], rows: [
    { title: "XS-1226-03", note: "2026-12-26 · 上海一号仓", value: channels[0], status: "¥12,800" },
    { title: "XS-1226-02", note: "2026-12-26 · 杭州三号仓", value: channels[1], status: "¥16,300" },
    { title: "XS-1226-01", note: "2026-12-26 · 苏州二号仓", value: channels[2], status: "¥4,900" },
  ] },
  rental: { headers: ["租赁设备 / 单号", "到期日", "租赁状态"], rows: [
    { title: "MacBook Air 15", note: "ZL-1058 · MA15SL1028", value: "2026-12-28", status: "租赁中" },
    { title: "iPad Air 11", note: "ZL-1023 · IPA11M1222", value: "2026-12-22", status: "已归还 · 待收款", href: entryHref("history", { inventoryId: "SC-1251" }) },
  ] },
  service: { headers: ["售后单 / 原机 SN", "售后类型", "处理进度"], rows: [
    { title: "SH-0328", note: "MB13BK1204", value: "维修", status: "待维修" },
    { title: "SH-0327", note: "IP15WH1203", value: "换货", status: "原机待检查", href: entryHref("serviceStock") },
  ] },
  serviceStock: { headers: ["暂存设备 / SN", "关联售后单", "处理进度"], rows: [
    { title: "iPhone 15", note: "IP15WH1203", value: "SH-0327", status: "原机待检查", href: entryHref("service") },
  ] },
  suppliers: { headers: ["供应商", "最近采购日期", "关联采购单"], rows: purchaseOrders.map(order => ({
    title: order.supplier, note: "采购供应商", value: order.date, status: order.number,
    href: entryHref("pending", { orderNumber: order.number }),
  })) },
  warehouses: { headers: ["仓库", "在库数量", "使用状态"], rows: warehouses.map(row => ({ ...row, note: "", status: "已启用" })) },
  channels: { headers: ["销售渠道", "关联业务", "使用状态"], rows: channels.map(title => ({
    title, note: "", value: "销售出库", status: "已启用", href: entryHref("sale", { channel: title }),
  })) },
  sku: { headers: ["品牌 / 型号", "配置", "产品类型"], rows: [
    { title: "ThinkPad X1 Carbon", note: "联想", value: "32 GB · 1 TB", status: "笔记本" },
    { title: "EliteBook 840", note: "惠普", value: "16 GB · 512 GB", status: "笔记本" },
  ] },
  workbook: { headers: ["工作簿 / 版本", "更新人", "编辑状态"], rows: [
    { title: "每日工单", note: "版本 26", value: "陈晓", status: "可编辑" },
    { title: "售后工单", note: "版本 12", value: "李宁", status: "已锁定" },
  ] },
  users: { headers: ["账号 / 角色", "授权仓库", "账号状态"], rows: [
    { title: "陈晓", note: "仓库管理员", value: "上海一号仓", status: "正常" },
    { title: "李宁", note: "未分配角色", value: "未授权", status: "待审核" },
    { title: "周诚", note: "未分配角色", value: "未授权", status: "待审核" },
  ] },
  print: { headers: ["标签模板", "纸张尺寸", "打印内容"], rows: [
    { title: "设备入库标签", note: "默认模板", value: "50 × 30 mm", status: "型号与编号" },
    { title: "序列号标签", note: "", value: "40 × 20 mm", status: "SN 条码" },
  ] },
  data: { headers: ["系统数据", "可用操作", "操作权限"], rows: [
    { title: "业务数据", note: "采购、库存、销售", value: "导出", status: "系统管理员" },
    { title: "基础资料", note: "供应商、仓库、渠道", value: "导入与导出", status: "系统管理员" },
  ] },
  account: { headers: ["个人资料", "当前设置", "状态"], rows: [
    { title: "陈晓", note: "仓库管理员", value: "上海一号仓", status: "正常" },
    { title: "登录会话", note: "Windows", value: "当前设备", status: "在线" },
  ] },
};
