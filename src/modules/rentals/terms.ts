export const billingLabels = { day: "按日", month: "按月", fixed: "固定总额" };
export const rentalLabels = { renting: "租赁中", returned: "已归还", purchased: "已买断" };
export const paymentLabels = { prepaid: "预付", postpaid: "后结" };
export const priceLabels = { original_unit: "沿用原单价", custom_unit: "本次单价", custom_total: "本次总额" };
export const rentLabels = { unpaid: "未收款", partially_paid: "部分收款", paid: "已收齐", refund_due: "待退款", unknown: "待核对" };
export const collectionLabels = { all: "全部", outstanding: "全部待收", ...rentLabels, overdue: "收款逾期" };
export const entryLabels = { terms: "收款约定", payment: "收款", refund: "退款", adjustment: "租金调整", deposit: "押金处理", reversal: "冲正" };
export const dueLabels = { overdue: "已逾期", today: "今日到期", soon: "3 天内到期", normal: "" };
export type BillingUnit = keyof typeof billingLabels;
export type PriceMode = keyof typeof priceLabels;
export type RentalStatus = keyof typeof rentalLabels;
export type PaymentPlan = keyof typeof paymentLabels;
export type EntryKind = keyof typeof entryLabels;
export type Due = keyof typeof dueLabels;
export type Period = {
  renewalId: string | null; startDate: string; endDate: string; billingUnit: BillingUnit; duration: number;
  priceMode: PriceMode | null; unitPrice: number; totalAmount: number;
  depositDelta?: number; depositAfter?: number; depositChangeReason?: string; note?: string;
};

export function billing(value: unknown): BillingUnit | undefined {
  if (value === "daily" || value === "day") return "day";
  if (value === "monthly" || value === "month") return "month";
  if (value === "fixed") return "fixed";
}

export function shift(day: string, count: number) {
  const date = new Date(day);
  if (!Number.isFinite(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function dueStatus(end: string | null, today: string): Due {
  if (!end) return "normal";
  if (end < today) return "overdue";
  if (end === today) return "today";
  return end <= shift(today, 3) ? "soon" : "normal";
}

// The end date is the billing boundary. End-of-month anniversaries fall on
// the last available day, e.g. Jan 31 to Feb 28 is one complete month.
export function duration(start: string, end: string, unit: BillingUnit) {
  if (!start || !end || end <= start || unit === "fixed") return 0;
  const from = new Date(start);
  const to = new Date(end);
  if (!Number.isFinite(+from) || !Number.isFinite(+to)) return 0;
  if (unit === "day") return Math.floor((+to - +from) / 86_400_000);
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth();
  const last = new Date(to);
  last.setUTCMonth(to.getUTCMonth() + 1, 0);
  const anniversary = Math.min(last.getUTCDate(), from.getUTCDate());
  return Math.max(0, months - Number(to.getUTCDate() < anniversary));
}

export function cents(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const amount = Number(match[2] + (match[3] || "").padEnd(2, "0")) * (match[1] ? -1 : 1);
  return Number.isSafeInteger(amount) && Math.round(amount / 100 * 100) === amount ? amount : null;
}
