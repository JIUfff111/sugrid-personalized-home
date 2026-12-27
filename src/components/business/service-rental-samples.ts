import { warehouseOptions } from "../original-home/inventory-totals";
import { beijingDate } from "./business-time";

// Separate order, machine and settlement snapshots.
export type RentalMachine = {
  preview?: boolean;
  buyout?: { number: string; price: number; applied: number; adjustment?: number };
  model: string;
  sn: string;
  code?: string;
  warehouse: string;
  status: "租赁中" | "已归还" | "已买断";
  start: string;
  end: string;
  actualEnd?: string;
  due?: "已逾期" | "今日到期" | "3 天内到期";
  rent: string;
  deposit: string;
  renewal?: { start: string; rent: string; originalRent: string; originalEnd: string };
};

export type BalanceChange = {
  received?: number;
  rent?: number;
  depositStatus?: "待处理" | "已退还" | "已处理" | "已抵买断款";
};

export type Receipt = {
  date: string;
  text: string;
  actor: string;
  reversal?: BalanceChange;
};
export type RentalOrder = {
  preview?: boolean;
  number: string;
  customer: string;
  phone: string;
  address: string;
  handler: string;
  seller: string;
  platform?: string;
  platformOrder?: string;
  machines: RentalMachine[];
  rent: number;
  received: number;
  deposit: number;
  depositStatus?: BalanceChange["depositStatus"];
  payment: string;
  plan: "预付" | "后结" | "待核对";
  collection: string;
  settlement?: "结束待收款" | "结束待结算" | "订单完结";
  billing: string;
  outstanding?: number;
  refund?: number;
  entries: Receipt[];
};

export function dueLabel(end: string): RentalMachine["due"] {
  const days = (Date.parse(end) - Date.parse(beijingDate())) / 86400000;
  if (days < 0) return "已逾期";
  if (days === 0) return "今日到期";
  if (days <= 3) return "3 天内到期";
}

export function pendingDeposit(order: RentalOrder) {
  if (order.depositStatus !== "待处理") return 0;
  return order.machines.reduce((sum, item) => item.status === "已归还" ? sum + Math.round(Number(item.deposit) * 100) : sum, 0) / 100;
}

// Review, detail and list use one balance preview for the current browser tab.
export function previewBalance(order: RentalOrder, change: BalanceChange): RentalOrder {
  const next = { ...order };
  next.received = Math.round((order.received + (change.received ?? 0)) * 100) / 100;
  next.rent = Math.round((order.rent + (change.rent ?? 0)) * 100) / 100;
  if (change.depositStatus) next.depositStatus = change.depositStatus;
  const due = Math.round((next.rent - next.received) * 100) / 100;
  next.outstanding = due > 0 ? due : undefined;
  next.refund = due < 0 ? -due : undefined;
  if (due > 0) next.payment = next.received ? "部分收款" : "待收款";
  else next.payment = due < 0 ? "待退款" : "租金已结清";
  if (next.plan === "待核对") {
    next.payment = "待核对";
    next.outstanding = undefined;
  }
  if (order.settlement) {
    if (next.outstanding) next.settlement = "结束待收款";
    else if (next.refund || next.depositStatus === "待处理" || next.plan === "待核对") next.settlement = "结束待结算";
    else next.settlement = "订单完结";
  }
  return next;
}

const [shanghai, suzhou, hangzhou] = warehouseOptions;
export const rentals: RentalOrder[] = [
  {
    number: "ZL-1058", customer: "林悦", phone: "138****6023", address: "上海 · 徐汇区", handler: "陈晓", seller: "许晴",
    machines: [{ model: "MacBook Air 15", sn: "MA15SL1028", code: "SC-1275", warehouse: shanghai, status: "租赁中",
      start: "2026-11-29", end: "2026-12-28", due: "3 天内到期", rent: "680", deposit: "2000" }],
    rent: 680, received: 680, deposit: 2000, payment: "租金已结清", plan: "预付", collection: "2026-11-29", billing: "固定租金",
    entries: [{ date: "2026-11-29", text: "收款 ¥680", actor: "陈晓", reversal: { received: -680 } }],
  },
  {
    number: "ZL-1023", customer: "周扬", phone: "159****3526", address: "上海 · 闵行区", handler: "陈晓", seller: "王宁",
    machines: [{ model: "iPad Air 11", sn: "IPA11M1222", code: "SC-1251", warehouse: shanghai, status: "已归还",
      start: "2026-12-16", end: "2026-12-22", actualEnd: "2026-12-22", rent: "210", deposit: "800" }],
    rent: 210, received: 0, deposit: 800, depositStatus: "已退还", payment: "待收款", plan: "后结", collection: "2026-12-26", billing: "按日计费",
    outstanding: 210, settlement: "结束待收款", entries: [{ date: "2026-12-22", text: "押金退还 ¥800", actor: "陈晓", reversal: { depositStatus: "待处理" } }],
  },
  {
    number: "ZL-1062", customer: "亦禾设计", phone: "185****2131", address: "苏州 · 吴中区", handler: "王珂", seller: "许晴",
    platform: "企业租赁", platformOrder: "YH-1219-16",
    machines: [
      { model: "ThinkPad X1 Carbon", sn: "TPX1G1110", code: "SC-1110", warehouse: suzhou, status: "租赁中", start: "2026-12-19", end: "2027-01-18", rent: "580", deposit: "1500" },
      { model: "ThinkPad X1 Carbon", sn: "TPX1G1112", code: "SC-1112", warehouse: suzhou, status: "租赁中", start: "2026-12-19", end: "2027-01-18", rent: "580", deposit: "1500" },
    ],
    rent: 1160, received: 1160, deposit: 3000, payment: "租金已结清", plan: "预付", collection: "2026-12-19", billing: "按月计费",
    entries: [{ date: "2026-12-19", text: "收款 ¥1,160", actor: "王珂", reversal: { received: -1160 } }],
  },
  {
    number: "ZL-1053", customer: "江南影像", phone: "186****6120", address: "杭州 · 余杭区", handler: "王珂", seller: "陈晓",
    machines: [
      { model: "MacBook Pro 16", sn: "MB16GR1122", warehouse: hangzhou, status: "租赁中", due: "今日到期", start: "2026-12-13", end: "2026-12-26", rent: "840", deposit: "3000",
        renewal: { start: "2026-12-20", originalEnd: "2026-12-19", originalRent: "420", rent: "420" } },
      { model: "Surface Pro 11", sn: "SP11SL1102", warehouse: hangzhou, status: "已归还", start: "2026-12-13", end: "2026-12-19", actualEnd: "2026-12-19", rent: "260", deposit: "1000" },
    ],
    rent: 1100, received: 680, deposit: 4000, payment: "部分收款", outstanding: 420, plan: "后结", collection: "2026-12-28", billing: "固定租金",
    entries: [{ date: "2026-12-20", text: "收款 ¥680", actor: "王珂", reversal: { received: -680 } }, { date: "2026-12-13", text: "约定后结 · 12 月 28 日收款", actor: "许晴" }],
  },
  {
    number: "ZL-1046", customer: "吴晨", phone: "130****4091", address: "苏州 · 高新区", handler: "陈晓", seller: "许晴",
    machines: [{ model: "iPad Pro 13", sn: "IPP13BK1102", code: "SC-1102", warehouse: suzhou, status: "租赁中", due: "已逾期", start: "2026-11-24", end: "2026-12-23", rent: "460", deposit: "1500" }],
    rent: 460, received: 0, deposit: 1500, payment: "待核对", plan: "待核对", collection: "", billing: "按月计费", entries: [],
  },
  {
    number: "ZL-1032", customer: "何文", phone: "136****1429", address: "上海 · 静安区", handler: "陈晓", seller: "王宁",
    machines: [{ model: "MacBook Air 13", sn: "MA13SG1122", warehouse: shanghai, status: "已归还", start: "2026-12-02", end: "2026-12-21", actualEnd: "2026-12-21", rent: "400", deposit: "1200" }],
    rent: 400, received: 500, deposit: 1200, depositStatus: "待处理", payment: "待退款", refund: 100, settlement: "结束待结算", plan: "预付", collection: "2026-12-02", billing: "固定租金",
    entries: [{ date: "2026-12-21", text: "租金调整 −¥100", actor: "陈晓", reversal: { rent: 100 } }, { date: "2026-12-02", text: "收款 ¥500", actor: "陈晓", reversal: { received: -500 } }],
  },
  {
    number: "ZL-1019", customer: "许宁", phone: "132****8410", address: "杭州 · 西湖区", handler: "王珂", seller: "许晴",
    machines: [{ model: "iPhone 15", sn: "IP15WH1009", warehouse: hangzhou, status: "已买断", start: "2026-11-10", end: "2026-12-09", actualEnd: "2026-12-08", rent: "340", deposit: "800",
      buyout: { number: "XS-1208-01", price: 3680, applied: 800 } }],
    rent: 340, received: 340, deposit: 800, depositStatus: "已抵买断款", payment: "租金已结清", settlement: "订单完结", plan: "预付", collection: "2026-11-10", billing: "固定租金",
    entries: [{ date: "2026-11-10", text: "收款 ¥340", actor: "王珂", reversal: { received: -340 } }, { date: "2026-11-10", text: "冲正原收款 ¥430", actor: "王珂" }, { date: "2026-11-10", text: "收款 ¥430 · 已冲正", actor: "王珂" }],
  },
];
