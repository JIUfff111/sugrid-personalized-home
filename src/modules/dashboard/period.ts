export class DashboardPeriodError extends Error {}

export type DashboardPeriod = {
  key: "thisMonth" | "lastMonth" | "last7Days" | "custom";
  label: string;
  dateFrom: string;
  dateTo: string;
};

const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function beijingDate(now: Date) {
  const parts = Object.fromEntries(calendar.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftDate(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validDate(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export function resolveDashboardPeriod(params: URLSearchParams, now: Date): DashboardPeriod {
  const key = params.get("period") || "thisMonth";
  const today = beijingDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (key) {
    case "thisMonth":
      return { key, label: "本月", dateFrom: monthStart, dateTo: today };
    case "last7Days":
      return { key, label: "近 7 天", dateFrom: shiftDate(today, -6), dateTo: today };
    case "lastMonth": {
      const dateTo = shiftDate(monthStart, -1);
      return { key, label: "上月", dateFrom: `${dateTo.slice(0, 7)}-01`, dateTo };
    }
    case "custom": {
      const dateFrom = params.get("dateFrom") || "";
      const dateTo = params.get("dateTo") || "";
      if (!validDate(dateFrom) || !validDate(dateTo)) throw new DashboardPeriodError("请选择有效的开始日期和结束日期");
      if (dateFrom > dateTo) throw new DashboardPeriodError("开始日期不能晚于结束日期");
      return { key, label: "自选日期", dateFrom, dateTo };
    }
    default:
      throw new DashboardPeriodError("经营统计周期无效");
  }
}
