// Aggregated values from the V2 demo snapshot; no item or order records.
const totals: Record<string, number> = {
  "上海 · 一号仓": 550,
  "苏州 · 二号仓": 400,
  "杭州 · 三号仓": 336,
};
export const warehouseOptions = Object.keys(totals);
export function inventoryTotal(warehouse: string) {
  return warehouse ? (totals[warehouse] ?? 0) : Object.values(totals).reduce((sum, value) => sum + value, 0);
}
