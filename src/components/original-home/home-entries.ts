import type { SessionUser } from "@/lib/auth";
import {
  ArrowLeftRight, ArrowRightLeft, BookOpen, Boxes, CalendarClock, ChartColumn,
  ClipboardList, ContactRound, Database, FilePlus2, Headset, History, Laptop, LayoutGrid,
  ListChecks, PackageCheck, PackageOpen, PackageSearch, Printer, ReceiptText, Settings2, type LucideIcon,
  Store, Tags, Truck, Undo2, UserRound, UsersRound, Warehouse,
} from "lucide-react";

// The preview resolves these destinations locally. Multiple actions can share a business route.
export const entries = {
  inventory: { label: "在库清单", icon: Boxes, path: "/inventory?status=current_stock" },
  devices: { label: "全部设备档案", icon: Laptop, path: "/inventory?status=all" },
  history: { label: "库存流转", icon: History, path: "/inventory?status=all" },
  analysis: { label: "库存分析", icon: ChartColumn, path: "/inventory/analysis" },
  transfer: { label: "库存调拨", icon: ArrowRightLeft, path: "/inventory?view=transfers" },
  orders: { label: "采购订单", icon: ClipboardList, path: "/orders" },
  purchase: { label: "新增采购单", icon: FilePlus2, path: "/orders" },
  pending: { label: "采购待入库", icon: PackageCheck, path: "/orders" },
  returns: { label: "供应商退货", icon: Undo2, path: "/sales/return" },
  sale: { label: "销售出库", icon: PackageOpen, path: "/sales/out" },
  records: { label: "销售记录", icon: ReceiptText, path: "/sales/records" },
  rental: { label: "租赁管理", icon: CalendarClock, path: "/rental" },
  service: { label: "售后处理", icon: Headset, path: "/after-sales" },
  serviceStock: { label: "售后暂存", icon: PackageSearch, path: "/after-sales?view=stock" },
  suppliers: { label: "供应商", icon: Truck, path: "/suppliers" },
  warehouses: { label: "仓库管理", icon: Warehouse, path: "/warehouses" },
  sku: { label: "手工 SKU 库", icon: Tags, path: "/settings/manual-skus" },
  channels: { label: "销售渠道", icon: Store, path: "/sales/channels" },
  workbook: { label: "数据工作簿", icon: BookOpen, path: "/data" },
  users: { label: "账号与权限", icon: UsersRound, path: "/settings/users" },
  print: { label: "标签设计", icon: Printer, path: "/settings/print" },
  data: { label: "系统数据管理", icon: Database, path: "/settings/data" },
  account: { label: "个人账号", icon: UserRound, path: "/settings/account" },
};

export type EntryKey = keyof typeof entries;
export type OverlayKey = "apps" | "search" | "alerts";
export type HomeAction = EntryKey | OverlayKey;
export type OpenEntry = (key: HomeAction, orderId?: string) => void;

// Keep the handoff paths intact. These views share a host route in the product.
const views: Partial<Record<EntryKey, string>> = {
  history: "tab=history",
  purchase: "action=new",
  pending: "status=pending",
};

export function entryHref(key: EntryKey, options: Record<string, string> = {}) {
  const [path, query] = entries[key].path.split("?");
  const params = new URLSearchParams(query);
  new URLSearchParams(views[key]).forEach((value, name) => params.set(name, value));
  for (const [name, value] of Object.entries(options)) {
    if (value) params.set(name, value);
  }
  return params.size ? `${path}?${params}` : path;
}

export function warehouseHref(key: EntryKey, warehouseId: string) {
  const scoped = ["inventory", "devices", "history", "analysis", "purchase"].includes(key);
  return entryHref(key, scoped ? { warehouseId } : {});
}

export function resolveEntry(path: string, query: Pick<URLSearchParams, "get">): EntryKey | undefined {
  if (path === "/settings/print/preview") return "print";
  if (path === "/transfers") return "transfer";
  if (path === "/after-sales/stock") return "serviceStock";
  if (path === "/sales/customer-return") return "service";
  if (path === "/inventory/movements") return "history";
  if (path === "/inventory") {
    if (query.get("view") === "transfers") return "transfer";
    if (query.get("tab") === "history" || query.get("view") === "movements") return "history";
    const status = query.get("status");
    if (status === "current_stock") return "inventory";
    return status || query.get("inventoryId") || query.get("sn") ? "devices" : "inventory";
  }
  if (path === "/orders") {
    if (query.get("action") === "new") return "purchase";
    return query.get("status") === "pending" || query.get("orderNumber") ? "pending" : "orders";
  }
  if (path === "/after-sales" && query.get("view") === "stock") return "serviceStock";
  return (Object.keys(entries) as EntryKey[]).find(key => entries[key].path === path);
}

export function landingPage(user: SessionUser) {
  if (user.role === "admin") return "/";
  return user.canViewInventory ? "/inventory" : "/settings/account";
}

export function allowsEntry(user: SessionUser, key: EntryKey, category?: string | null) {
  if (key === "account") return true;
  if (key === "data") return user.role === "admin" && user.isSystemAccount;
  if (key === "workbook" && user.role !== "admin") {
    if (category === "after-sales" || category === "daily") return user.workbookPermissions[category].access !== "none";
    return !category && Object.values(user.workbookPermissions).some(permission => permission.access !== "none");
  }
  if (key === "inventory" || key === "devices") return user.canViewInventory;
  if (key === "analysis" || key === "transfer" || key === "history") return user.canViewInventory && user.role !== "viewer";
  return user.role === "admin";
}

export function allowedAddress(user: SessionUser, href: string) {
  if (!href.startsWith("/") || href.startsWith("//") || /[\\\r\n\t]/.test(href)) return false;
  const url = new URL(href, "https://workspace.invalid");
  if (url.pathname !== href.split(/[?#]/)[0]) return false;
  if (url.pathname === "/" || url.pathname === "/original-home") return user.role === "admin";
  if (url.pathname === "/settings/print/preview") return user.role !== "viewer" && user.canViewInventory;
  const entry = resolveEntry(url.pathname, url.searchParams);
  if (!entry || !allowsEntry(user, entry, url.searchParams.get("category"))) return false;
  const warehouse = url.searchParams.get("warehouseId");
  return !warehouse || user.role !== "warehouse_manager" || user.warehouses.some(w => w.id === warehouse && w.status === "active");
}

export function loginDestination(user: SessionUser, params: URLSearchParams) {
  const target = params.get("returnTo") || params.get("next");
  return target && allowedAddress(user, target) ? target : landingPage(user);
}

export function workspaceKey(user: SessionUser, testMode: boolean) {
  const warehouses = user.warehouses.filter(w => w.status === "active").map(w => w.id).sort();
  return "sugrid.work-pages.v2." + JSON.stringify([testMode, user.id, user.role, user.isSystemAccount,
    user.canViewInventory, user.canEditInventory, warehouses]);
}

export type WorkTarget = { entry: EntryKey; href: string; id: string; title: string };

// Restored pages need their display names before their editors are mounted.
export const workbookPages = {
  daily: { id: "daily-26", name: "每日工单 · 12 月" },
  handover: { id: "daily-25", name: "仓库交接记录" },
  audit: { id: "daily-24", name: "年末设备核对表" },
  service: { id: "service-12", name: "售后工单 · 12 月" },
  followUp: { id: "service-11", name: "售后跟进记录" },
};

// Purchase numbers are display text. Identity follows the persisted order ID.
export function workTarget(href: string): WorkTarget | undefined {
  const [path, query] = href.split("?");
  const params = new URLSearchParams(query);
  const entry = resolveEntry(path, params);
  if (!entry) return;
  const url = params.size ? `${path}?${params}` : path;
  if (entry === "purchase") {
    const number = params.get("orderNumber");
    const record = params.get("recordId");
    if (record) return { entry, href: url, id: `draft:id:${record}`, title: number || "采购草稿" };
    if (number) return { entry, href: url, id: `draft:${number}`, title: number };
    // A supplier or SKU shortcut starts a specific order. Never reuse a form
    // that was initialized for a different supplier, product or warehouse.
    const supplier = params.get("supplierId") || params.get("supplier");
    const sku = params.get("manualSkuId");
    const warehouse = params.get("warehouseId");
    if (supplier || sku || warehouse) {
      const id = `purchase:${JSON.stringify([supplier, sku, warehouse])}`;
      const source = params.get("supplierName") || params.get("supplier") || params.get("modelName") || params.get("warehouseName");
      return { entry, href: url, id, title: source ? `采购 · ${source}` : entries.purchase.label };
    }
    return { entry, href: url, id: "purchase", title: entries.purchase.label };
  }
  if (entry === "inventory" || entry === "devices") return { entry, href: url, id: "inventory", title: "库存清单" };
  if (entry === "pending") return { entry, href: url, id: "orders", title: entries.orders.label };
  if (entry === "sale") {
    const codes = [params.get("inventoryId"), ...(params.get("ids") || "").split(",")].filter(Boolean);
    const channel = params.get("channelId") || params.get("channel");
    if (codes.length || channel) {
      const source = codes.length > 1 ? `${codes.length} 台设备` : params.get("sn") || params.get("channel") || "指定设备";
      return { entry, href: url, id: `sale:${JSON.stringify([channel, codes])}`, title: `出库 · ${source}` };
    }
  }
  const book = params.get("workbook");
  if (entry === "workbook" && book) {
    const title = Object.values(workbookPages).find(item => item.id === book)?.name ?? `工作簿 · ${book}`;
    return { entry, href: url, id: `book:${book}`, title };
  }
  if (path === "/settings/print/preview") return { entry, href: url, id: "print-preview", title: "标签预览" };
  if (entry === "print") {
    const template = params.get("templateId");
    const id = template ? `print:${template}` : "print";
    const title = params.get("templateName") || entries.print.label;
    return { entry, href: url, id, title };
  }
  return { entry, href: url, id: entry, title: entries[entry].label };
}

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
  { icon: ArrowLeftRight, title: "调拨待审批", detail: "上海一号仓发往苏州二号仓 · 6 台", target: "transfer", params: { transferId: "DB-1226-01" } },
  { icon: CalendarClock, title: "租赁即将到期", detail: "租赁单 ZL-1058 · 还有 2 天到期", target: "rental", params: { orderKey: "order:ZL-1058" } },
  { icon: ListChecks, title: "租赁待收款", detail: "租赁单 ZL-1023 · 设备已归还", target: "rental", params: { orderKey: "order:ZL-1023" } },
  { icon: Settings2, title: "售后处理超时", detail: "售后单 SH-0328 · 已签收超过 24 小时", target: "service", params: { recordId: "SH-0328" } },
  { icon: ContactRound, title: "注册待审核", detail: "2 个账号等待审核", target: "users", params: { status: "pending" } },
] as const;

export const purchaseOrders = [
  { number: "CG-1221-08", supplier: "远景数码", date: "2026-12-21", quantity: 26, amount: "86,800" },
  { number: "CG-1223-03", supplier: "恒信科技", date: "2026-12-23", quantity: 12, amount: "43,200" },
  { number: "CG-1225-06", supplier: "云海电子", date: "2026-12-25", quantity: 18, amount: "58,600" },
];

// The dashboard's count is independent of its short list of order previews.
export const pendingOrderCount = 3;
export const returnCount = 2;
