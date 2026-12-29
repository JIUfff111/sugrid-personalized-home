import type { InventoryItem } from "./read";

export const dimensions = ["产品类型", "品牌", "型号", "去向", "自定义状态", "供应商", "归属仓", "连续在仓天数"] as const;
export type Dimension = typeof dimensions[number];

export const attention = {
  "在仓 ≥90 天": (item: InventoryItem) => (item.days ?? 0) >= 90,
  "逾期未还": (item: InventoryItem) => item.overdue,
  "待核实": (item: InventoryItem) => item.destination === "待核实" || item.inboundDays === null
    || (item.destination === "在库" && item.days === null) || (item.destination === "出租中" && !item.dueDate),
};

function ageBand(days: number | null) {
  if (days === null) return "日期待核实";
  if (days <= 7) return "0–7 天";
  if (days <= 30) return "8–30 天";
  return days < 90 ? "31–89 天" : "90 天及以上";
}

// Use IDs for warehouse/status groups. Two different definitions can share a
// display name, and an operator may rename one while a report is open.
export function groupOf(item: InventoryItem, dimension: Dimension) {
  let label: string;
  let identity: string | undefined;
  switch (dimension) {
    case "产品类型": label = item.type; break;
    case "品牌": label = item.brand; break;
    case "型号": label = item.model; break;
    case "去向": label = item.destination; break;
    case "供应商": label = item.inbound.supplier; break;
    case "归属仓": label = item.warehouse; identity = item.warehouseId; break;
    case "自定义状态": label = item.customStatusName; identity = item.customStatusId; break;
    case "连续在仓天数":
      if (item.destination !== "在库") return null;
      label = ageBand(item.days);
      break;
  }
  return { key: "group:" + (identity ?? label ?? ""), label: label || "未设置" };
}

export function reportDimension(value: string | null) {
  return dimensions.find(label => label === value) ?? dimensions[0];
}

export function drillScope(params: URLSearchParams) {
  const dimension = reportDimension(params.get("dimension"));
  const selected = params.get("group") || "";
  const alerts = Object.entries(attention).map(([label, matches]) => ({ label, matches, key: "关注-" + label }));
  const alert = alerts.find(row => row.key === selected);
  function includes(item: InventoryItem, bucket = groupOf(item, dimension)) {
    if (alert) return alert.matches(item);
    return !!bucket && (!selected || selected === bucket.key);
  }
  return { dimension, selected, alerts, alert, includes };
}
