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
  { model: "MacBook Pro 14", icon: Laptop, code: "SC-1028", sn: "MB14CN0826", warehouse: warehouseOptions[0], source: "采购入库" },
  { model: "ThinkPad X1 Carbon", icon: Laptop, code: "SC-1125", sn: "TPX1G0915", warehouse: warehouseOptions[1], source: "调拨签收" },
  { model: "iPhone 16 Pro", icon: Smartphone, code: "SC-1236", sn: "IP16CN1123", warehouse: warehouseOptions[2], source: "采购入库" },
  { model: "iPad Air 11", icon: Tablet, code: "SC-1251", sn: "IPA11M1222", warehouse: warehouseOptions[0], source: "租赁归还" },
];

export function findDevices(query: string, warehouse = "") {
  const term = query.trim().toLowerCase();
  return devices.filter(device => (!warehouse || device.warehouse === warehouse)
    && [device.model, device.code, device.sn].some(field => field.toLowerCase().includes(term)));
}
