import { AuthError, type AuthUser } from "@/lib/auth";
import db from "@/lib/db";
import { delayedServices, dueRentals, pendingApprovals, unpaidRentals } from "./alert-queries";
import { beijingDate } from "./period";

export type DashboardAlert = {
  id: string;
  kind: "after_sale" | "transfer" | "users" | "rental";
  level: "info" | "warning" | "danger";
  title: string;
  detail: string;
  href: string;
};
export type AlertsData = { items: DashboardAlert[] };

const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });

function serviceAlert(record: ReturnType<typeof delayedServices>[number]): DashboardAlert {
  const tracking = record.returnTrackingNo?.trim() || "未登记寄回快递号";
  const model = record.model?.trim() || "";
  const brand = record.brand?.trim() || "";
  const product = model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
  let progress = record.status === "processing" ? "处理中" : "待开始处理";
  if (record.resolutionType === "exchange") progress = record.reservedReplacementId ? "待发替换机" : "待备货";
  return {
    id: `after-sale:${record.id}`, kind: "after_sale", level: "danger",
    title: `售后快递 ${tracking} 已签收满 24 小时 · ${progress}`,
    detail: `售后单 ${record.afterSaleNo} · ${product || "历史机型未记录"} · SN ${record.sn} · 签收于 ${record.receivedAt}`,
    href: `/after-sales?recordId=${encodeURIComponent(record.id)}`,
  };
}

function rentalAlert(order: ReturnType<typeof dueRentals>[number]): DashboardAlert {
  const count = order.overdue + order.today + order.soon;
  const parts = [];
  if (order.overdue) parts.push(`逾期 ${order.overdue} 台`);
  if (order.today) parts.push(`今日到期 ${order.today} 台`);
  if (order.soon) parts.push(`3 天内到期 ${order.soon} 台`);
  parts.push(`最早到期 ${order.earliest}`);
  return {
    id: `rental:${order.orderKey}`, kind: "rental", level: order.overdue || order.today ? "danger" : "warning",
    title: `租赁单 ${order.rentalNo} · ${order.customerName.trim() || "未填写客户姓名"} 有 ${count} 台机器需跟进`,
    detail: parts.join(" · "), href: `/rental?orderKey=${encodeURIComponent(order.orderKey)}`,
  };
}

function collectionAlert(order: ReturnType<typeof unpaidRentals>[number]): DashboardAlert {
  const balance = currency.format(order.outstandingCents / 100);
  const parts = [order.customerName, `待收租金 ${balance}`];
  if (order.collectionDate) parts.push(`约定收款 ${order.collectionDate}`);
  return {
    id: `rental-collection:${order.orderKey}`, kind: "rental", level: order.overdue ? "danger" : "warning",
    title: `租赁单 ${order.rentalNo} · ${order.overdue ? "收款逾期" : "租赁结束待收款"}`,
    detail: parts.filter(Boolean).join(" · "), href: `/rental?orderKey=${encodeURIComponent(order.orderKey)}&panel=settlement`,
  };
}

export function alerts(user: AuthUser, now = new Date()): AlertsData {
  if (user.role === "warehouse_manager") return { items: [] };
  if (user.role !== "admin") throw new AuthError("FORBIDDEN", "无权查看业务提醒");
  const today = beijingDate(now);
  return db.transaction(() => {
    const items = delayedServices(db, now).map(serviceAlert);
    const { transfers, users } = pendingApprovals(db);
    if (transfers) items.push({
      id: "transfers:pending", kind: "transfer", level: "warning", title: "有调拨申请待审批",
      detail: `当前有 ${transfers} 条调拨申请等待管理员处理`, href: "/inventory?view=transfers",
    });
    if (users) items.push({
      id: "users:pending", kind: "users", level: "warning", title: "有新账号待审核",
      detail: `当前有 ${users} 个注册账号等待管理员审核`, href: "/settings/users?status=pending",
    });
    return { items: items.concat(dueRentals(db, today).map(rentalAlert), unpaidRentals(db, today).map(collectionAlert)) };
  })();
}
