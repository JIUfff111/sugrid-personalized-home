import type { ServiceOperation } from "./service-actions";

// Dates, settlement labels and available actions belong to the preview snapshot.
export type RentalMachine = { model: string; sn: string; code?: string };
export type RentalOrder = {
  number: string;
  customer: string;
  handler: string;
  machines: RentalMachine[];
  start: string;
  end: string;
  status: string;
  due?: string;
  rent: string;
  deposit: string;
  payment: string;
  collection: string;
  transaction: string;
  actions: readonly ServiceOperation[];
};

const activeRentalActions = ["登记续租", "确认归还", "租赁转买断", "异常跟进"] as const;
export const rentals: RentalOrder[] = [
  {
    number: "ZL-1058", customer: "林悦", handler: "陈晓", start: "2026-11-29", end: "2026-12-28",
    machines: [{ model: "MacBook Air 15", sn: "MA15SL1028", code: "SC-1275" }],
    status: "租赁中", due: "2 天后到期", rent: "¥680", deposit: "¥2,000", payment: "租金已结清",
    collection: "预付 · 2026-11-29", transaction: "2026-11-29 收款 ¥680", actions: activeRentalActions,
  },
  {
    number: "ZL-1023", customer: "周扬", handler: "陈晓", start: "2026-12-16", end: "2026-12-22",
    machines: [{ model: "iPad Air 11", sn: "IPA11M1222", code: "SC-1251" }],
    status: "已归还", rent: "¥210", deposit: "已退还", payment: "待收款",
    collection: "后结 · 2026-12-26", transaction: "2026-12-22 押金退还 ¥800", actions: [],
  },
  {
    number: "ZL-1062", customer: "亦禾设计", handler: "王珂", start: "2026-12-19", end: "2027-01-18",
    machines: [{ model: "ThinkPad X1 Carbon", sn: "TPX1G1110" }, { model: "ThinkPad X1 Carbon", sn: "TPX1G1112" }],
    status: "租赁中", rent: "¥1,160", deposit: "¥3,000", payment: "租金已结清",
    collection: "预付 · 2026-12-19", transaction: "2026-12-19 收款 ¥1,160", actions: activeRentalActions,
  },
];

export const serviceTypes = ["维修", "换货", "退货退款"];
export type ServiceRecord = {
  number: string;
  model: string;
  sn: string;
  code?: string;
  sale: string;
  channel: string;
  type: string;
  issue: string;
  stage: string;
  tracking: string;
  received?: string;
  handler: string;
  condition: string;
  location: string;
  replacement?: string;
  overdue?: boolean;
  stored: boolean;
  actions: readonly ServiceOperation[];
};

export const serviceRecords: ServiceRecord[] = [
  {
    number: "SH-0328", model: "MacBook Pro 13", sn: "MB13BK1204", code: "SC-1004", sale: "XS-1226-03", channel: "门店零售",
    type: "维修", issue: "无法正常充电", stage: "待维修", tracking: "SF12042816", received: "2026-12-25 08:20:00",
    handler: "李宁", condition: "外观完好，随附电源适配器", location: "上海 · 一号仓", overdue: true, stored: true,
    actions: ["开始维修", "补充机器状况", "取消售后"],
  },
  {
    number: "SH-0327", model: "iPhone 15", sn: "IP15WH1203", code: "SC-1003", sale: "XS-1226-01", channel: "线上商城",
    type: "换货", issue: "屏幕触控异常", stage: "原机待检查", tracking: "SF12031726", received: "2026-12-26 09:32:00",
    handler: "陈晓", condition: "屏幕无破损，待检测", location: "苏州 · 二号仓", replacement: "IP15WH1216 · 已发货 · SF12163312",
    stored: true, actions: ["检查原机", "补充机器状况"],
  },
  {
    number: "SH-0326", model: "Surface Pro 11", sn: "SP11BK1212", sale: "XS-1224-05", channel: "企业采购",
    type: "退货退款", issue: "配置与需求不符", stage: "待确认退款与入库", tracking: "SF12241583", received: "2026-12-26 10:08:00",
    handler: "王珂", condition: "配件齐全，检查合格", location: "杭州 · 三号仓", stored: true, actions: ["确认退款并恢复库存", "补充机器状况"],
  },
  {
    number: "SH-0325", model: "iPad Pro 11", sn: "IPP11BK1105", sale: "XS-1223-01", channel: "门店零售",
    type: "换货", issue: "摄像头无法对焦", stage: "待签收", tracking: "SF11053752", handler: "李宁",
    condition: "待签收后检查", location: "寄回途中", stored: false, actions: ["确认收件", "取消售后"],
  },
  {
    number: "SH-0324", model: "MacBook Air 13", sn: "MA13SL1102", sale: "XS-1207-02", channel: "线上商城",
    type: "维修", issue: "更换键盘", stage: "已归还客户", tracking: "SF11027528", received: "2026-12-18 14:35:00",
    handler: "陈晓", condition: "更换后功能正常", location: "客户处", stored: false, actions: [],
  },
  {
    number: "SH-0323", model: "ThinkPad X1 Carbon", sn: "TPX1G1203", sale: "XS-1208-04", channel: "企业采购",
    type: "维修", issue: "接口接触不良", stage: "维修中", tracking: "SF12244137", received: "2026-12-26 10:22:00",
    handler: "王珂", condition: "接口松动，维修中", location: "上海 · 一号仓", stored: true,
    actions: ["记录维修进展", "确认已归还客户"],
  },
  {
    number: "SH-0322", model: "iPhone 16 Pro", sn: "IP16CN1220", sale: "XS-1212-01", channel: "门店零售",
    type: "换货", issue: "通话杂音", stage: "待预留替换机", tracking: "SF12124416", received: "2026-12-26 10:36:00",
    handler: "李宁", condition: "已核对故障", location: "杭州 · 三号仓", stored: true, actions: ["选择替换机", "补充机器状况"],
  },
  {
    number: "SH-0321", model: "iPad Air 11", sn: "IPA11M1215", sale: "XS-1218-03", channel: "线上商城",
    type: "换货", issue: "屏幕亮点", stage: "替换机待发货", tracking: "SF12183762", received: "2026-12-26 09:21:00",
    handler: "陈晓", condition: "屏幕无磕碰", location: "上海 · 一号仓", replacement: "IPA11M1223 · 已预留", stored: true,
    actions: ["登记替换机发货", "选择替换机"],
  },
];
