import { CircuitBoard, Laptop, Smartphone, Tablet } from "lucide-react";

// The original V2 demo snapshot supplies the warehouse names and totals.
const totals: Record<string, number> = {
  "上海 · 一号仓": 550,
  "苏州 · 二号仓": 400,
  "杭州 · 三号仓": 336,
};
export const warehouseOptions = Object.keys(totals);
export function inventoryTotal(warehouse: string) {
  return warehouse ? (totals[warehouse] ?? 0) : Object.values(totals).reduce((sum, value) => sum + value, 0);
}

export const stockCost: Record<string, string> = {
  "": "3,938,600",
  "上海 · 一号仓": "1,742,000",
  "苏州 · 二号仓": "1,208,000",
  "杭州 · 三号仓": "988,600",
};

export const devices = [
  {
    model: "MacBook Pro 14", icon: Laptop, code: "SC-1028", sn: "MB14CN0826", warehouse: warehouseOptions[0], source: "采购入库",
    type: "笔记本电脑", spec: "M4 Pro · 24 GB · 512 GB", date: "2026-12-26", cost: 12600, from: "远景数码",
  },
  {
    model: "ThinkPad X1 Carbon", icon: Laptop, code: "SC-1125", sn: "TPX1G0915", warehouse: warehouseOptions[1], source: "调拨签收",
    type: "笔记本电脑", spec: "Ultra 7 · 32 GB · 1 TB", date: "2026-12-25", cost: 7980, from: warehouseOptions[0],
  },
  {
    model: "iPhone 16 Pro", icon: Smartphone, code: "SC-1236", sn: "IP16CN1123", warehouse: warehouseOptions[2], source: "采购入库",
    type: "手机", spec: "原色钛金属 · 256 GB", date: "2026-12-24", cost: 5360, from: "云海电子",
  },
  {
    model: "iPad Air 11", icon: Tablet, code: "SC-1251", sn: "IPA11M1222", warehouse: warehouseOptions[0], source: "租赁归还",
    type: "平板电脑", spec: "M3 · 星光色 · 128 GB", date: "2026-12-22", cost: 3180, from: "租赁单 ZL-1023",
  },
  {
    model: "MacBook Air 13", icon: Laptop, code: "SC-1081", sn: "MA13MC1220", warehouse: warehouseOptions[1], source: "采购入库",
    type: "笔记本电脑", spec: "M3 · 16 GB · 512 GB", date: "2026-12-20", cost: 5490, from: "恒信科技",
  },
  {
    model: "Xiaomi 15 Pro", icon: Smartphone, code: "SC-1203", sn: "XM15WH1219", warehouse: warehouseOptions[2], source: "调拨签收",
    type: "手机", spec: "白色 · 16 GB · 512 GB", date: "2026-12-19", cost: 3480, from: warehouseOptions[1],
  },
  {
    model: "Surface Pro 11", icon: Tablet, code: "SC-1268", sn: "SP11BK1217", warehouse: warehouseOptions[1], source: "采购入库",
    type: "平板电脑", spec: "X Plus · 16 GB · 256 GB", date: "2026-12-17", cost: 4850, from: "远景数码",
  },
  {
    model: "HP EliteBook 840", icon: Laptop, code: "SC-1094", sn: "HP84CN1216", warehouse: warehouseOptions[0], source: "采购入库",
    type: "笔记本电脑", spec: "i7 · 16 GB · 512 GB", date: "2026-12-16", cost: 3650, from: "云海电子",
  },
];

// Keep devices with a hold or an outstanding movement out of the free-stock pickers.
const samples = [
  ...devices.map(item => ({ ...item, destination: "在库" })),
  {
    model: "MacBook Air 15", icon: Laptop, code: "SC-1275", sn: "MA15SL1028", warehouse: warehouseOptions[0], source: "租赁出库",
    type: "笔记本电脑", spec: "M3 · 16 GB · 512 GB", date: "2026-11-29", cost: 5980, from: "租赁单 ZL-1058", destination: "出租中",
  },
  {
    model: "MacBook Pro 13", icon: Laptop, code: "SC-1004", sn: "MB13BK1204", warehouse: warehouseOptions[0], source: "售后签收",
    type: "笔记本电脑", spec: "M2 · 24 GB · 2 TB", date: "2026-12-25", cost: 10600, from: "售后单 SH-0328", destination: "售后暂存",
  },
  {
    model: "iPhone 15", icon: Smartphone, code: "SC-1003", sn: "IP15WH1203", warehouse: warehouseOptions[1], source: "换货暂存",
    type: "手机", spec: "白色 · 256 GB", date: "2026-12-26", cost: 3800, from: "售后单 SH-0327", destination: "售后暂存",
  },
  {
    model: "MacBook Pro 16", icon: Laptop, code: "SC-1006", sn: "MB16SG1206", warehouse: warehouseOptions[2], source: "销售出库",
    type: "笔记本电脑", spec: "M4 Pro · 24 GB · 1 TB", date: "2026-12-26", cost: 14100, from: "销售单 XS-1226-02", destination: "已售",
  },
  { ...devices[0], code: "SC-0986", sn: "MB14EX0914", date: "2026-09-14", cost: 12400, destination: "在库" },
  { ...devices[4], code: "SC-1139", sn: "MA13GL1216", date: "2026-12-16", destination: "在库" },
  { ...devices[3], code: "SC-1252", sn: "IPA11M1223", date: "2026-12-23", source: "采购入库", from: "远景数码", destination: "在库" },
  { ...devices[3], model: "iPad Pro 13", code: "SC-1102", sn: "IPP13BK1102", date: "2026-11-24", spec: "M4 · 深空黑 · 256 GB", cost: 6290,
    warehouse: warehouseOptions[1], source: "租赁出库", from: "租赁单 ZL-1046", destination: "出租中" },
  { ...devices[1], code: "SC-1110", sn: "TPX1G1110", date: "2026-12-19", source: "租赁出库", from: "租赁单 ZL-1062", destination: "出租中" },
  { ...devices[1], code: "SC-1112", sn: "TPX1G1112", date: "2026-12-19", source: "租赁出库", from: "租赁单 ZL-1062", destination: "出租中" },
  { ...devices[2], code: "SC-1280", sn: "IP16CN1201", date: "2026-12-25", source: "调拨发运", from: "调拨单 DB-1225-06", destination: "调拨在途" },
  { ...devices[5], model: "Xiaomi 15 Pro", code: "SC-1177", sn: "XM15WH1215", date: "2026-12-25", cost: 3400, source: "申请退供", from: "退供单 TG-1225-03", destination: "退供中" },
  { ...devices[3], code: "SC-1010", sn: "IPA11M1207", date: "2026-12-12", source: "完成退供", from: "退供单 TG-1212-01", destination: "已退供" },
  { ...devices[1], code: "SC-1082", sn: "TPX1G0117", date: "2026-12-21", source: "状态登记", from: "外借测试", destination: "外部保管" },
  { ...devices[6], code: "SC-1019", sn: "SP11BK1201", date: "2026-12-22", source: "状态登记", from: "盘点复核", destination: "待核实" },
  { model: "GeForce RTX 4070", icon: CircuitBoard, code: "SC-1206", sn: "RTX4070OC12", warehouse: warehouseOptions[2],
    type: "显卡", spec: "RTX 4070 · 12 GB · GDDR6X", source: "采购入库", date: "2026-12-02", cost: 3250, from: "云海电子", destination: "在库" },
];

const firstEntries: Record<string, [string, string, string]> = {
  "SC-1125": ["2026-11-25", "恒信科技", warehouseOptions[0]],
  "SC-1203": ["2026-12-03", "云海电子", warehouseOptions[1]],
  "SC-1251": ["2026-12-12", "远景数码", warehouseOptions[0]],
  "SC-1275": ["2026-11-25", "远景数码", warehouseOptions[0]],
  "SC-1004": ["2026-12-04", "远景数码", warehouseOptions[0]],
  "SC-1003": ["2026-12-03", "云海电子", warehouseOptions[1]],
  "SC-1006": ["2026-12-06", "恒信科技", warehouseOptions[2]],
  "SC-1280": ["2026-12-01", "云海电子", warehouseOptions[2]],
  "SC-1177": ["2026-12-15", "云海电子", warehouseOptions[2]],
  "SC-1010": ["2026-12-07", "恒信科技", warehouseOptions[0]],
  "SC-1082": ["2026-12-01", "恒信科技", warehouseOptions[1]],
  "SC-1019": ["2026-12-01", "远景数码", warehouseOptions[1]],
  "SC-1102": ["2026-11-02", "远景数码", warehouseOptions[1]],
  "SC-1110": ["2026-11-10", "恒信科技", warehouseOptions[1]],
  "SC-1112": ["2026-11-12", "恒信科技", warehouseOptions[1]],
};

export function inbound(item: typeof samples[number] & { inbound?: { date: string; supplier: string; warehouse: string; purchaseNo: string } }) {
  if (item.inbound) return item.inbound;
  const [date, supplier, warehouse] = firstEntries[item.code] || [item.date, item.from, item.warehouse];
  const purchaseNo = `CG-${date.slice(5).replace("-", "")}-${item.code.slice(-2)}`;
  return { date, supplier, warehouse, purchaseNo };
}

// Searchable columns of the local inventory snapshot. Dates and durations belong to the same snapshot as the dashboard.
const details: Record<string, [string, string, string, string, string, string, string]> = {
  "MacBook Pro 14": ["Apple", "M4 Pro", "24 GB", "512 GB", "14 英寸", "深空黑", "2024"],
  "ThinkPad X1 Carbon": ["联想", "Ultra 7", "32 GB", "1 TB", "14 英寸", "黑色", "2024"],
  "iPhone 16 Pro": ["Apple", "A18 Pro", "8 GB", "256 GB", "6.3 英寸", "原色钛金属", "2024"],
  "iPad Air 11": ["Apple", "M3", "8 GB", "128 GB", "11 英寸", "星光色", "2025"],
  "iPad Pro 13": ["Apple", "M4", "8 GB", "256 GB", "13 英寸", "深空黑", "2024"],
  "MacBook Air 13": ["Apple", "M3", "16 GB", "512 GB", "13 英寸", "午夜色", "2024"],
  "Xiaomi 15 Pro": ["小米", "骁龙 8 至尊版", "16 GB", "512 GB", "6.73 英寸", "白色", "2024"],
  "Surface Pro 11": ["微软", "X Plus", "16 GB", "256 GB", "13 英寸", "黑色", "2024"],
  "HP EliteBook 840": ["惠普", "i7", "16 GB", "512 GB", "14 英寸", "银色", "2023"],
  "MacBook Air 15": ["Apple", "M3", "16 GB", "512 GB", "15 英寸", "银色", "2024"],
  "MacBook Pro 13": ["Apple", "M2", "24 GB", "2 TB", "13 英寸", "深空灰", "2022"],
  "iPhone 15": ["Apple", "A16", "6 GB", "256 GB", "6.1 英寸", "白色", "2023"],
  "MacBook Pro 16": ["Apple", "M4 Pro", "24 GB", "1 TB", "16 英寸", "深空黑", "2024"],
  "GeForce RTX 4070": ["华硕", "", "", "", "", "黑色", "2023"],
};

const holds: Record<string, [string, string]> = {
  "SC-0986": ["展厅样机", "一楼展厅 · 展示中"], "SC-1139": ["检测中", "电池检测 · 暂停出库"],
  "SC-1206": ["检测中", "显存检测"], "SC-1082": ["外借测试", "上海体验店 · 李宁"], "SC-1019": ["盘点复核", "库位待确认"],
};

export const snapshotDate = "2026-12-26";
const elapsed = (date: string) => (Date.parse(snapshotDate) - Date.parse(date)) / 86400000;

export const archives = samples.map(item => {
  const [brand, cpu, ram, storage, screen, color, year] = details[item.model];
  const [customStatusId, remarks] = holds[item.code] || ["", ""];
  const gpu = item.type === "显卡" ? item.model : "";
  const touchScreen = ["平板电脑", "手机"].includes(item.type) ? "1" : item.type === "显卡" ? "" : "0";
  const days = item.destination === "在库" ? elapsed(item.date) : null;
  const first = inbound(item);
  const reservation = item.code === "SC-1252" ? "SH-0321" : "";
  const eligible = item.destination === "在库" && !customStatusId && !reservation;
  const dueDate = item.destination === "出租中" ? ({ "SC-1102": "2026-12-23", "SC-1275": "2026-12-28" }[item.code] || "2027-01-18") : "";
  return { ...item, inbound: first, inboundDays: elapsed(first.date), overdue: !!dueDate && dueDate < snapshotDate,
    brand, cpu, ram, storage, screen, color, year, gpu, touchScreen, customStatusId, remarks, days, dueDate,
    reservation, business: eligible ? ["sales", "rentals", "transfers", "supplierReturns"] : customStatusId ? ["paused"] : [] };
});

export type Device = typeof archives[number] & { skuNote?: string };

export function findDevices(query: string, warehouse = "", all = false) {
  const term = query.trim().toLowerCase();
  return archives.filter(device => (all || device.destination === "在库") && (!warehouse || device.warehouse === warehouse)
    && [device.model, device.code, device.sn, device.spec, device.from, device.type, device.brand, device.remarks].some(field => field.toLowerCase().includes(term)));
}
