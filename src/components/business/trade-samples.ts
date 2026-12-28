import { archives, warehouseOptions } from "../original-home/inventory-totals";
import { channels } from "./directory-data";

function sold(code: string, price: string, service = "") {
  const device = archives.find(item => item.code === code)!;
  return { ...device, price, service };
}

export const salesLedger = [
  {
    number: "XS-1226-03", date: "2026-12-24", warehouse: warehouseOptions[0], channel: channels[0],
    amount: "12,800", cost: "10,600", margin: "2,200", tracking: "门店自提", status: "有效销售",
    items: [sold("SC-1004", "12,800", "SH-0328")],
  },
  {
    number: "XS-1226-02", date: "2026-12-26", warehouse: warehouseOptions[2], channel: channels[1],
    amount: "16,300", cost: "14,100", margin: "2,200", tracking: "SF120561702212", status: "有效销售",
    items: [sold("SC-1006", "16,300")],
  },
  {
    number: "XS-1226-01", date: "2026-12-23", warehouse: warehouseOptions[1], channel: channels[2],
    amount: "4,900", cost: "3,850", margin: "1,050", tracking: "SF120561702209", status: "有效销售",
    items: [sold("SC-1003", "4,900", "SH-0327")],
  },
  {
    number: "XS-1225-01", date: "2026-12-25", warehouse: warehouseOptions[1], channel: channels[0],
    amount: "10,980", cost: "10,340", margin: "640", tracking: "门店自提", status: "已撤销",
    items: [sold("SC-1081", "5,880"), sold("SC-1268", "5,100")],
  },
].sort((a, b) => b.date.localeCompare(a.date));

export const returnLedger = [
  {
    number: "TG-1225-03", date: "2026-12-25", supplier: "云海电子", amount: "6,800", status: "退货中", reason: "规格不符",
    items: [
      { model: "Xiaomi 15 Pro", sn: "XM15WH1215", order: "CG-1215-06", price: "3,400" },
      { model: "Xiaomi 15 Pro", sn: "XM15WH1216", order: "CG-1215-06", price: "3,400" },
    ],
  },
  {
    number: "TG-1223-02", date: "2026-12-23", supplier: "远景数码", amount: "5,400", status: "退货中", reason: "质量问题",
    items: [{ model: "MacBook Air 13", sn: "MA13SL18002", order: "CG-1218-02", price: "5,400" }],
  },
  {
    number: "TG-1212-01", date: "2026-12-12", supplier: "恒信科技", amount: "3,180", status: "已完成", reason: "多余库存",
    items: [{ model: "iPad Air 11", sn: "IPA11M1207", order: "CG-1207-01", price: "3,180" }],
  },
];
