import type { DashboardData } from "@/modules/dashboard/overview";

export function salesTrend({ byDate, period }: Pick<DashboardData, "byDate" | "period">) {
  const amounts = new Map(byDate.map(day => [day.name, day.amount]));
  const series: number[] = [];
  const labels: string[] = [];
  const last = Date.parse(period.dateTo);
  for (let day = Date.parse(period.dateFrom); day <= last; day += 86_400_000) {
    const key = new Date(day).toISOString().slice(0, 10);
    labels.push(`${Number(key.slice(5, 7))}/${key.slice(8)}`);
    series.push(amounts.get(key) ?? 0);
  }
  const peak = Math.max(1, ...series);
  const unit = 10 ** Math.floor(Math.log10(peak / 4));
  const step = Math.max(1, Math.ceil(peak / 4 / unit) * unit);
  const intervals = Math.min(6, series.length - 1);
  const ticks = Array.from({ length: intervals + 1 }, (_, i) => Math.round(i * (series.length - 1) / Math.max(1, intervals)));
  return { labels, series, step, ticks };
}
