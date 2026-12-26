import {
  ArrowLeftRight, ArrowRightLeft, BookOpen, Boxes, CalendarClock, ChartColumn,
  ClipboardList, ContactRound, Database, FilePlus2, Headset, History, Laptop, LayoutGrid,
  ListChecks, PackageCheck, PackageOpen, PackageSearch, Printer, ReceiptText, Settings2, type LucideIcon,
  Store, Tags, Truck, Undo2, UserRound, UsersRound, Warehouse,
} from "lucide-react";

// The preview resolves these destinations locally. Multiple actions can share a business route.
export const entries = {
  inventory: { label: "在库清单", icon: Boxes, path: "/inventory?status=current_stock", hint: "按仓库查看实际在库设备。" },
  devices: { label: "全部设备档案", icon: Laptop, path: "/inventory?status=all", hint: "按型号、设备编号或 SN 查找设备。" },
  history: { label: "库存流转", icon: History, path: "/inventory?status=all", hint: "选择设备查看流转履历。" },
  analysis: { label: "库存分析", icon: ChartColumn, path: "/inventory/analysis", hint: "查看各仓库的在库数量与采购成本。" },
  transfer: { label: "库存调拨", icon: ArrowRightLeft, path: "/inventory?view=transfers", hint: "发起跨仓调拨，跟进审批、发运和签收。" },
  orders: { label: "采购订单", icon: ClipboardList, path: "/orders", hint: "查看采购草稿和已入库的订单。" },
  purchase: { label: "新增采购单", icon: FilePlus2, path: "/orders", hint: "登记采购信息和设备明细，确认入库后生成设备档案。" },
  pending: { label: "采购待入库", icon: PackageCheck, path: "/orders", hint: "核对采购明细和设备序列号，跟进未入库订单。" },
  returns: { label: "供应商退货", icon: Undo2, path: "/sales/return", hint: "创建退货单，跟进退供中的设备并确认退货完成。" },
  sale: { label: "销售出库", icon: PackageOpen, path: "/sales/out", hint: "选择出库设备，登记销售渠道、成交价和销售日期。" },
  records: { label: "销售记录", icon: ReceiptText, path: "/sales/records", hint: "按销售日期和渠道查询出库明细。" },
  rental: { label: "租赁管理", icon: CalendarClock, path: "/rental", hint: "登记出租、续租、归还和买断，跟进租金与押金结算。" },
  service: { label: "售后处理", icon: Headset, path: "/after-sales", hint: "登记售后收机，跟进维修、换货、客户退货与退款。" },
  serviceStock: { label: "售后暂存", icon: PackageSearch, path: "/after-sales?view=stock", hint: "核对暂存设备，处理售后原机回库。" },
  suppliers: { label: "供应商", icon: Truck, path: "/suppliers", hint: "查询和维护采购供应商资料。" },
  warehouses: { label: "仓库管理", icon: Warehouse, path: "/warehouses", hint: "维护仓库资料和启用状态。" },
  sku: { label: "手工 SKU 库", icon: Tags, path: "/settings/manual-skus", hint: "维护产品型号与配置规格。" },
  channels: { label: "销售渠道", icon: Store, path: "/sales/channels", hint: "管理销售出库使用的渠道。" },
  workbook: { label: "数据工作簿", icon: BookOpen, path: "/data", hint: "查看每日工单和售后工单，协作整理业务记录。" },
  users: { label: "账号与权限", icon: UsersRound, path: "/settings/users", hint: "审核注册账号，管理角色、授权仓库和业务权限。" },
  print: { label: "标签设计", icon: Printer, path: "/settings/print", hint: "管理设备标签模板与打印样式。" },
  data: { label: "系统数据管理", icon: Database, path: "/settings/data", hint: "由内置系统管理员维护系统数据及导入导出。" },
  account: { label: "个人账号", icon: UserRound, path: "/settings/account", hint: "查看个人信息，管理密码和登录会话。" },
};

export type EntryKey = keyof typeof entries;
export type HomeAction = EntryKey | "apps" | "search" | "alerts";
export type OpenEntry = (key: HomeAction, orderNumber?: string) => void;

export const shortcuts = ["sale", "transfer", "rental", "service", "apps"] as const;
export const allApps = { icon: LayoutGrid, label: "全部应用" };

export const groups = [
  { title: "采购", icon: ClipboardList, items: ["orders", "purchase", "pending", "returns"] },
  { title: "库存", icon: Boxes, items: ["inventory", "devices", "history", "transfer", "analysis"] },
  { title: "销售与服务", icon: Store, items: ["sale", "records", "rental", "service", "serviceStock"] },
  { title: "基础资料", icon: BookOpen, items: ["suppliers", "warehouses", "sku", "channels", "workbook"] },
  { title: "系统与账号", icon: Settings2, items: ["account", "users", "print", "data"] },
] as const satisfies readonly { title: string; icon: LucideIcon; items: readonly EntryKey[] }[];

export const alerts = [
  { icon: ArrowLeftRight, title: "调拨待审批", detail: "上海一号仓发往苏州二号仓 · 6 台", target: "transfer" },
  { icon: CalendarClock, title: "租赁即将到期", detail: "租赁单 ZL-1058 · 还有 2 天到期", target: "rental" },
  { icon: ListChecks, title: "租赁待收款", detail: "租赁单 ZL-1023 · 设备已归还", target: "rental" },
  { icon: Settings2, title: "售后处理超时", detail: "售后单 SH-0328 · 已签收超过 24 小时", target: "service" },
  { icon: ContactRound, title: "注册待审核", detail: "2 个账号等待审核", target: "users" },
] as const;

export const purchaseOrders = [
  { number: "CG-1221-08", supplier: "远景数码", date: "2026-12-21", quantity: 26, amount: "86,800" },
  { number: "CG-1223-03", supplier: "恒信科技", date: "2026-12-23", quantity: 12, amount: "43,200" },
  { number: "CG-1225-06", supplier: "云海电子", date: "2026-12-25", quantity: 18, amount: "58,600" },
];

export const returnCount = 2;
