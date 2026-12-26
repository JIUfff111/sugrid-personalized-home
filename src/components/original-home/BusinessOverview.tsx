import { useState, type CSSProperties } from "react";
import { ArrowUpRight } from "lucide-react";
import type { OpenEntry } from "./home-entries";

// Fixed visual samples. Daily sales are expressed in thousands of yuan.
const december = [12, 16, 13, 18, 14, 13, 16, 22, 19, 21, 18, 20, 26, 24, 20, 17, 21, 19, 23, 27, 24, 22, 29, 31, 26, 34];
const november = [16, 14, 12, 19, 15, 17, 20, 17, 22, 23, 18, 24, 25, 22, 20, 22, 17, 18, 13, 12, 16, 20, 26, 24, 17, 19, 20, 23, 19, 25];
const periods = {
  last7Days: { label: "近 7 天", amount: "193,000", quantity: 54, profit: "27,380", month: 12, start: 20, series: december.slice(-7) },
  thisMonth: { label: "本月", amount: "545,000", quantity: 168, profit: "82,650", month: 12, start: 1, series: december },
  lastMonth: { label: "上月", amount: "575,000", quantity: 179, profit: "85,240", month: 11, start: 1, series: november },
};
type Period = keyof typeof periods;

function SalesTrend({ period }: { period: Period }) {
  const { series, start, month } = periods[period];
  const [point, setPoint] = useState(series.length - 1);
  const [inspecting, setInspecting] = useState(false);
  const last = series.length - 1;
  const date = (index: number) => `${month}/${String(start + index).padStart(2, "0")}`;
  const value = `${date(point)}  ¥${(series[point] * 1000).toLocaleString("zh-CN")}`;
  // Each pair of samples is joined horizontally at the endpoints, without overshoot.
  const step = 600 / last;
  const path = series.map((amount, index) => {
    const x = index * step;
    const y = 40 - amount;
    if (!index) return `M0 ${y}`;
    return `C${x - step * .58} ${40 - series[index - 1]} ${x - step * .42} ${y} ${x} ${y}`;
  }).join(" ");
  const ticks = period === "last7Days" ? [0, 1, 2, 3, 4, 5, 6] : [0, 5, 10, 15, 20, last];
  const marker = { "--sample": `${100 * point / last}%`, "--value": `${100 * series[point] / 40}%` } as CSSProperties;

  return (
    <div className="sales-trend">
      <div className="trend-scale" aria-hidden="true">
        {[4, 3, 2, 1, 0].map(tick => <span key={tick}>{tick ? `${tick}万` : "0"}</span>)}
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
        {ticks.map(index => <span className="trend-tick" key={index} style={{ left: `${100 * index / last}%` }}>{date(index)}</span>)}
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

export function BusinessOverview({ open }: { open: OpenEntry }) {
  const [period, setPeriod] = useState<Period>("thisMonth");
  const sales = periods[period];
  return (
    <section className="sales-panel" aria-labelledby="sales-title">
      <div className="card-head">
        <h2 id="sales-title">经营概览</h2>
        <div className="period-switch" role="group" aria-label="销售统计周期">
          {(Object.keys(periods) as Period[]).map(key => (
            <button key={key} type="button" aria-pressed={key === period} onClick={() => setPeriod(key)}>{periods[key].label}</button>
          ))}
        </div>
      </div>
      <dl className="sales-metrics" aria-live="polite">
        <div className="sales-amount"><dt>销售额</dt><dd><small>¥</small>{sales.amount}</dd></div>
        <div><dt>有效销售台数</dt><dd>{sales.quantity}<small>台</small></dd></div>
        <div><dt>估算毛利</dt><dd><small>¥</small>{sales.profit}</dd></div>
      </dl>
      <SalesTrend key={period} period={period} />
      <div className="card-foot">
        <span>毛利未扣除退款及其他费用</span>
        <button type="button" className="text-button" onClick={() => open("records")}>销售记录<ArrowUpRight size={15} aria-hidden="true" /></button>
      </div>
    </section>
  );
}
