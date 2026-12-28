import { useState, type CSSProperties } from "react";
import { ArrowUpRight } from "lucide-react";
import type { OpenEntry } from "./home-entries";
import type { DashboardData } from "@/modules/dashboard/overview";
import { salesTrend } from "./sales-trend";

const periods = { last7Days: "近 7 天", thisMonth: "本月", lastMonth: "上月" };
export type Period = keyof typeof periods;
const compact = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });

function SalesTrend({ data }: { data: DashboardData }) {
  const { series, labels, step: unit, ticks } = salesTrend(data);
  const [point, setPoint] = useState(series.length - 1);
  const [inspecting, setInspecting] = useState(false);
  const last = series.length - 1;
  const value = `${labels[point]}  ¥${money.format(series[point])}`;
  // Each pair of samples is joined horizontally at the endpoints, without overshoot.
  const span = Math.max(1, last);
  const step = 600 / span;
  const height = (index: number) => 40 - series[index] * 10 / unit;
  const path = series.map((_, index) => {
    const x = index * step;
    const y = height(index);
    if (!index) return last ? `M0 ${y}` : `M0 ${y} H600`;
    return `C${x - step * .58} ${height(index - 1)} ${x - step * .42} ${y} ${x} ${y}`;
  }).join(" ");
  const marker = { "--sample": `${100 * point / span}%`, "--value": `${25 * series[point] / unit}%` } as CSSProperties;

  return (
    <div className="sales-trend">
      <div className="trend-scale" aria-hidden="true">
        {[4, 3, 2, 1, 0].map(tick => <span key={tick}>{compact.format(tick * unit)}</span>)}
      </div>
      <div className="trend-plot" style={marker}>
        <svg viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="sales-wash" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--blue-bright)" stopOpacity=".12" />
              <stop offset="1" stopColor="var(--blue-glow)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="sales-line" x1="0" y1="0" x2="1" y2="0">
              <stop stopColor="var(--blue-mid)" />
              <stop offset="1" stopColor="var(--blue-bright)" />
            </linearGradient>
          </defs>
          <path d={`${path} L600 40 H0Z`} fill="url(#sales-wash)" />
          <path d={path} stroke="url(#sales-line)" strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="trend-marker" />
        {ticks.map(index => <span className="trend-tick" key={index} style={{ left: `${100 * index / span}%` }}>{labels[index]}</span>)}
        {inspecting && <output className="trend-tooltip" aria-hidden="true">{value}</output>}
        <input type="range" min="0" max={last} value={point} aria-label="每日销售额" aria-valuetext={value}
          onChange={event => setPoint(event.target.valueAsNumber)}
          onPointerMove={event => {
            const { left, width } = event.currentTarget.getBoundingClientRect();
            setPoint(Math.max(0, Math.min(last, Math.round((event.clientX - left) * last / width))));
            setInspecting(true);
          }}
          onPointerLeave={event => {
            if (!event.currentTarget.matches(":focus")) setInspecting(false);
          }}
          onFocus={() => setInspecting(true)} onBlur={() => setInspecting(false)} />
      </div>
    </div>
  );
}

export function BusinessOverview({ open, data, period, setPeriod }: {
  open: OpenEntry; data?: DashboardData; period: Period; setPeriod: (period: Period) => void;
}) {
  const sales = data?.stats;
  return (
    <section className="sales-panel" aria-labelledby="sales-title">
      <div className="card-head">
        <h2 id="sales-title">经营概览</h2>
        <div className="period-switch" role="group" aria-label="销售统计周期">
          {(Object.keys(periods) as Period[]).map(key => (
            <button key={key} type="button" aria-pressed={key === period} onClick={() => setPeriod(key)}>{periods[key]}</button>
          ))}
        </div>
      </div>
      <dl className="sales-metrics" aria-live="polite">
        <div className="sales-amount"><dt>销售额</dt><dd><small>¥</small>{sales ? money.format(sales.salesAmount) : "—"}</dd></div>
        <div><dt>有效销售台数</dt><dd>{sales?.salesQuantity ?? "—"}<small>台</small></dd></div>
        <div><dt>估算毛利</dt><dd><small>¥</small>{sales ? money.format(sales.salesProfit) : "—"}</dd></div>
      </dl>
      {data ? <SalesTrend key={`${period}-${data.period.dateTo}`} data={data} /> : <div className="sales-trend" />}
      <div className="card-foot">
        <span>毛利未扣除退款及其他费用</span>
        <button type="button" className="text-button" onClick={() => open("records")}>销售记录<ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>
    </section>
  );
}
