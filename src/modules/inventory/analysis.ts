import type { SessionUser } from "@/lib/auth";
import db from "@/lib/db";
import { pageOf } from "@/lib/trade";
import { beijingDate } from "@/modules/dashboard/period";
import { reportRows, type InventoryItem } from "./read";
import { drillScope, groupOf } from "./report-scope";

type Count = { count: number; cents: number };
type Group = Count & { key: string; label: string };
function summarize({ count, cents }: Count) {
  return { count, cost: cents / 100, average: count ? Math.round(cents / count) / 100 : null };
}

function analysis(user: SessionUser, params: URLSearchParams, today: string) {
  const scope = drillScope(params);
  const summary = { count: 0, cents: 0 };
  const matching = { count: 0, cents: 0 };
  const groups = new Map<string, Group>();
  const statuses = new Map<string, string>();
  const alerts = scope.alerts.map(row => ({ ...row, count: 0, cents: 0 }));
  const { page, pageSize } = pageOf(Number.MAX_SAFE_INTEGER, params);
  // Keep just the requested page and the last partial page. All aggregates
  // include every matching machine even on an out-of-range request.
  let last: InventoryItem[] = [];
  let requested: InventoryItem[] | undefined;
  for (const { item, cents } of reportRows(user, params, today)) {
    if (item.customStatusId) statuses.set(item.customStatusId, item.customStatusName);
    summary.count++;
    summary.cents += cents;
    for (const row of alerts) {
      if (!row.matches(item)) continue;
      row.count++;
      row.cents += cents;
    }
    const label = groupOf(item, scope.dimension);
    if (label) {
      const group = groups.get(label.key) ?? { ...label, count: 0, cents: 0 };
      group.count++;
      group.cents += cents;
      groups.set(label.key, group);
    }
    if (!scope.includes(item, label)) continue;
    if (matching.count % pageSize === 0) {
      last = [];
      if (matching.count / pageSize === page - 1) requested = last;
    }
    last.push(item);
    matching.count++;
    matching.cents += cents;
  }
  const metric = params.get("metric") === "按成本" ? "cents" : "count";
  const ranked = [...groups.values()].sort((a,b) => b[metric] - a[metric] || a.label.localeCompare(b.label, "zh-CN"));
  const present = (row: Group) => ({ key: row.key, label: row.label, ...summarize(row) });
  const label = scope.selected ? scope.alert?.label || groups.get(scope.selected)?.label || "原分组已无匹配设备"
    : scope.dimension === "连续在仓天数" ? "在库设备" : "全部匹配";
  const selectedStatuses = params.getAll("customStatusId").map(id => statuses.get(id) || "未匹配状态");
  return { today, selectedStatuses, summary: summarize(summary), groups: ranked.map(present), alerts: alerts.map(present),
    details: { label, ...summarize(matching), ...pageOf(matching.count, params), items: requested ?? last } };
}

export function readAnalysis(user: SessionUser, params: URLSearchParams, now = new Date()) {
  return db.transaction(() => analysis(user, params, beijingDate(now)))();
}

export type AnalysisData = ReturnType<typeof readAnalysis>;
