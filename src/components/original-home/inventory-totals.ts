import { Laptop, Smartphone, Tablet } from "lucide-react";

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
    type: "笔记本", spec: "M4 Pro · 24 GB · 512 GB", date: "2026-12-26", cost: 12600, from: "远景数码",
  },
  {
    model: "ThinkPad X1 Carbon", icon: Laptop, code: "SC-1125", sn: "TPX1G0915", warehouse: warehouseOptions[1], source: "调拨签收",
    type: "笔记本", spec: "Ultra 7 · 32 GB · 1 TB", date: "2026-12-25", cost: 7980, from: warehouseOptions[0],
  },
  {
    model: "iPhone 16 Pro", icon: Smartphone, code: "SC-1236", sn: "IP16CN1123", warehouse: warehouseOptions[2], source: "采购入库",
    type: "手机", spec: "原色钛金属 · 256 GB", date: "2026-12-24", cost: 5360, from: "云海电子",
  },
  {
    model: "iPad Air 11", icon: Tablet, code: "SC-1251", sn: "IPA11M1222", warehouse: warehouseOptions[0], source: "租赁归还",
    type: "平板", spec: "M3 · 星光色 · 128 GB", date: "2026-12-22", cost: 3180, from: "租赁单 ZL-1023",
  },
  {
    model: "MacBook Air 13", icon: Laptop, code: "SC-1081", sn: "MA13MC1220", warehouse: warehouseOptions[1], source: "采购入库",
    type: "笔记本", spec: "M3 · 16 GB · 512 GB", date: "2026-12-20", cost: 5490, from: "恒信科技",
  },
  {
    model: "Xiaomi 15 Pro", icon: Smartphone, code: "SC-1203", sn: "XM15WH1219", warehouse: warehouseOptions[2], source: "调拨签收",
    type: "手机", spec: "白色 · 16 GB · 512 GB", date: "2026-12-19", cost: 3480, from: warehouseOptions[1],
  },
  {
    model: "Surface Pro 11", icon: Tablet, code: "SC-1268", sn: "SP11BK1217", warehouse: warehouseOptions[1], source: "采购入库",
    type: "平板", spec: "X Plus · 16 GB · 256 GB", date: "2026-12-17", cost: 4850, from: "远景数码",
  },
  {
    model: "HP EliteBook 840", icon: Laptop, code: "SC-1094", sn: "HP84CN1216", warehouse: warehouseOptions[0], source: "采购入库",
    type: "笔记本", spec: "i7 · 16 GB · 512 GB", date: "2026-12-16", cost: 3650, from: "云海电子",
  },
];

// Inventory pickers use the on-hand samples above. Search and archives also include machines away from the warehouse.
export const archives = [
  ...devices.map(item => ({ ...item, destination: "在库" })),
  {
    model: "MacBook Air 15", icon: Laptop, code: "SC-1275", sn: "MA15SL1028", warehouse: warehouseOptions[0], source: "租赁出库",
    type: "笔记本", spec: "M3 · 16 GB · 512 GB", date: "2026-11-29", cost: 5980, from: "租赁单 ZL-1058", destination: "出租中",
  },
  {
    model: "MacBook Pro 13", icon: Laptop, code: "SC-1004", sn: "MB13BK1204", warehouse: warehouseOptions[0], source: "售后签收",
    type: "笔记本", spec: "M2 · 24 GB · 2 TB", date: "2026-12-25", cost: 10600, from: "售后单 SH-0328", destination: "售后暂存",
  },
  {
    model: "iPhone 15", icon: Smartphone, code: "SC-1003", sn: "IP15WH1203", warehouse: warehouseOptions[1], source: "换货暂存",
    type: "手机", spec: "白色 · 256 GB", date: "2026-12-26", cost: 3800, from: "售后单 SH-0327", destination: "售后暂存",
  },
  {
    model: "MacBook Pro 16", icon: Laptop, code: "SC-1006", sn: "MB16SG1206", warehouse: warehouseOptions[2], source: "销售出库",
    type: "笔记本", spec: "M4 Pro · 24 GB · 1 TB", date: "2026-12-26", cost: 14100, from: "销售单 XS-1226-02", destination: "已售",
  },
];

export type Device = typeof archives[number];

export function findDevices(query: string, warehouse = "", all = false) {
  const term = query.trim().toLowerCase();
  return archives.filter(device => (all || device.destination === "在库") && (!warehouse || device.warehouse === warehouse)
    && [device.model, device.code, device.sn, device.spec, device.from, device.type].some(field => field.toLowerCase().includes(term)));
}
