import { warehouseOptions, type Device } from "../original-home/inventory-totals";
import { channels } from "./directory-data";
import { salesLedger } from "./trade-samples";

export const money = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export type SaleMachine = {
  code: string;
  model: string;
  sn: string;
  spec: string;
  price: number;
  cost: number;
  exchange: boolean;
  service: string;
  warehouse: string;
  originalSpec?: string;
  change?: { ram: string; storage: string };
  note?: string;
};

export type SaleOrder = {
  number: string;
  orderNo: string;
  channel: string;
  date: string;
  warehouse: string;
  status: string;
  tracking: string;
  items: SaleMachine[];
  rental?: string;
  remark?: string;
  cancelReason?: string;
};

export type SaleLine = { item: Device; price: string; note: string; change?: SaleMachine["change"] };
export type SaleHeader = { channel: string; date: string; number: string; tracking: string; remark: string };

export function saleMachine({ item, change, price, note }: SaleLine): SaleMachine {
  const { code, model, sn, warehouse, cost, spec } = item;
  const configured = change ? [item.cpu, change.ram, change.storage].filter(Boolean).join(" · ") : spec;
  return {
    code, model, sn, warehouse, cost, spec: configured, originalSpec: change && spec, change,
    price: Number(price), note: note.trim(), exchange: false, service: "",
  };
}

export function canCancelSale(order: SaleOrder) {
  return order.status === "有效销售" && !order.rental && !order.items.some(item => item.service || item.exchange);
}

// Sales snapshots keep the original cost even if the asset is later reconfigured.
const regular: SaleOrder[] = salesLedger.map(order => {
  const items = order.items.map(({ code, model, sn, spec, price, cost, service }) => ({
    code, model, sn, spec, price: Number(price.replaceAll(",", "")),
    cost: order.items.length === 1 ? Number(order.cost.replaceAll(",", "")) : cost,
    exchange: false, service, warehouse: order.warehouse,
  }));
  if (order.number === "XS-1226-01") {
    items.push({ ...items[0], code: "", sn: "IP15WH1216", price: 0, cost: 0, exchange: true });
  }
  return { ...order, orderNo: `SO-${order.number.slice(3)}`, items };
});

// Older sales referenced by the service and rental workspaces lack current inventory IDs.
const history = [
  { ref: "1224-05", service: "SH-0326", sn: "SP11BK1212", model: "Surface Pro 11", price: 6980, cost: 4850, channel: channels[1], warehouse: warehouseOptions[2] },
  { ref: "1223-01", service: "SH-0325", sn: "IPP11BK1105", model: "iPad Pro 11", price: 5890, cost: 4620, channel: channels[0], warehouse: warehouseOptions[0] },
  { ref: "1218-03", service: "SH-0321", sn: "IPA11M1215", model: "iPad Air 11", price: 4100, cost: 3200, channel: channels[2], warehouse: warehouseOptions[0] },
  { ref: "1212-01", service: "SH-0322", sn: "IP16CN1220", model: "iPhone 16 Pro", price: 6480, cost: 5300, channel: channels[0], warehouse: warehouseOptions[2] },
  { ref: "1208-04", service: "SH-0323", sn: "TPX1G1203", model: "ThinkPad X1 Carbon", price: 9100, cost: 7600, channel: channels[1], warehouse: warehouseOptions[0] },
  { ref: "1208-01", service: "", sn: "IP15WH1009", model: "iPhone 15", price: 3680, cost: 3260, channel: "租赁买断", warehouse: warehouseOptions[2], rental: "ZL-1019" },
  { ref: "1207-02", service: "SH-0324", sn: "MA13SL1102", model: "MacBook Air 13", price: 6480, cost: 5260, channel: channels[2], warehouse: warehouseOptions[1] },
];

const archived: SaleOrder[] = history.map(({ ref, warehouse, channel, rental, ...item }) => ({
  number: `XS-${ref}`, orderNo: rental || `SO-${ref}`, channel, warehouse, rental,
  status: "有效销售", tracking: rental ? "原机买断" : "未记录", date: `2026-12-${ref.slice(2, 4)}`,
  items: [{ ...item, warehouse, code: "", spec: "历史配置未记录", exchange: false }],
}));

export const saleOrders = [...regular, ...archived].sort((a, b) => b.date.localeCompare(a.date));

export function saleTotals(items: SaleMachine[]) {
  const machines = items.filter(item => !item.exchange);
  const amount = machines.reduce((value, item) => value + Math.round(item.price * 100), 0);
  const cost = machines.reduce((value, item) => value + Math.round(item.cost * 100), 0);
  return { quantity: machines.length, amount: amount / 100, cost: cost / 100, profit: (amount - cost) / 100, exchanges: items.length - machines.length };
}
