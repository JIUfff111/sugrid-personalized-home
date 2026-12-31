export const columnDefinitions = {
  machine: { label: "机型", width: 154 },
  productType: { label: "产品类型", width: 110 },
  brand: { label: "品牌", width: 96 },
  model: { label: "型号", width: 156 },
  year: { label: "年份", width: 80 },
  serial: { label: "SN / 编号", width: 100 },
  sn: { label: "SN / IMEI", width: 148 },
  itemNumber: { label: "编号", width: 110 },
  configuration: { label: "配置", width: 108 },
  cpu: { label: "CPU", width: 130 },
  ram: { label: "内存", width: 88 },
  storage: { label: "硬盘", width: 88 },
  gpu: { label: "显卡", width: 148 },
  screen: { label: "屏幕", width: 105 },
  touchScreen: { label: "触屏", width: 75 },
  warehouse: { label: "归属仓", width: 75 },
  status: { label: "去向与资格", width: 98 },
  statusOnly: { label: "状态与业务资格", width: 132 },
  destination: { label: "当前去向", width: 120 },
  purchasePrice: { label: "采购价", width: 78 },
  inbound: { label: "首次入库", width: 92 },
  inboundDate: { label: "首次入库日期", width: 123 },
  inboundDays: { label: "在仓 / 入库天数", width: 126 },
  remarks: { label: "备注", width: 75 },
  machineRemark: { label: "机器备注", width: 166 },
  skuRemark: { label: "SKU 备注", width: 166 },
  source: { label: "采购来源", width: 134 },
  supplier: { label: "供应商", width: 120 },
  purchaseNo: { label: "采购单号", width: 134 },
};

export type ColumnKey = keyof typeof columnDefinitions;
export type StockColumn = {
  key: ColumnKey;
  visible: boolean;
  width: number;
  freeze: "left" | "none" | "right";
};
export type StockTableSettings = {
  density: "compact" | "normal" | "comfortable";
  columns: StockColumn[];
};

export const columnGroups: { summary: ColumnKey; details: ColumnKey[] }[] = [
  { summary: "machine", details: ["productType", "brand", "model", "year"] },
  { summary: "serial", details: ["sn", "itemNumber"] },
  { summary: "configuration", details: ["cpu", "ram", "storage", "gpu", "screen", "touchScreen"] },
  { summary: "warehouse", details: [] },
  { summary: "status", details: ["statusOnly", "destination"] },
  { summary: "purchasePrice", details: [] },
  { summary: "inbound", details: ["inboundDate", "inboundDays"] },
  { summary: "remarks", details: ["machineRemark", "skuRemark"] },
  { summary: "source", details: ["supplier", "purchaseNo"] },
];

export const defaultSettings: StockTableSettings = {
  density: "normal",
  columns: columnGroups.flatMap(({ summary, details }) => [summary, ...details].map(key => ({
    key,
    visible: key === summary && key !== "source",
    width: columnDefinitions[key].width,
    freeze: key === "machine" ? "left" : "none",
  }))),
};

export const minWidth = 75;
export const maxWidth = 600;
export const maxFrozen = 4;

export function clampWidth(width: number) {
  return Math.max(minWidth, Math.min(maxWidth, Math.round(width)));
}

export function restoreColumns(saved: unknown, { viewer = false } = {}): StockTableSettings {
  if (!saved || typeof saved !== "object" || !("columns" in saved) || !Array.isArray(saved.columns)) return defaultSettings;
  const density = "density" in saved && (saved.density === "compact" || saved.density === "comfortable")
    ? saved.density : "normal";
  const remaining = new Map(defaultSettings.columns.map(column => [column.key, column]));
  const columns: StockColumn[] = [];
  let pins = 0;
  for (const value of saved.columns) {
    const base = remaining.get(value?.key);
    if (!base) continue;
    remaining.delete(base.key);
    const visible = value.visible === true;
    const pin = value.freeze === "left" || value.freeze === "right";
    const freeze = visible && pin && ++pins <= maxFrozen ? value.freeze : "none";
    const width = Number.isFinite(value.width) ? clampWidth(value.width) : base.width;
    columns.push({ key: base.key, visible, width, freeze });
  }
  if (!columns.some(column => column.visible)) return defaultSettings;
  // Earlier viewer layouts omitted the price field entirely. An explicit hidden field is a user choice.
  const price = remaining.get("purchasePrice");
  if (viewer && price) {
    const inbound = columns.findIndex(column => column.key === "inbound");
    columns.splice(inbound < 0 ? columns.length : inbound, 0, price);
    remaining.delete("purchasePrice");
  }
  for (const column of remaining.values()) columns.push({ ...column, visible: false });
  return { density, columns };
}

export function visibleColumns(columns: StockColumn[]) {
  const rank = { left: 0, none: 1, right: 2 };
  return columns.filter(column => column.visible).sort((a, b) => rank[a.freeze] - rank[b.freeze]);
}

export function toggleColumn(columns: StockColumn[], key: ColumnKey) {
  const group = columnGroups.find(group => group.summary === key || group.details.includes(key))!;
  const conflicts = key === group.summary ? group.details : [group.summary];
  const next = columns.map(column => {
    if (column.key === key) return { ...column, visible: !column.visible };
    if (conflicts.includes(column.key) && column.visible) return { ...column, visible: false };
    return column;
  });
  // Returning to a previously hidden column must respect newly pinned columns.
  if (next.filter(column => column.visible && column.freeze !== "none").length > maxFrozen) {
    return next.map(column => column.key === key ? { ...column, freeze: "none" as const } : column);
  }
  return next;
}

export function swapColumns(columns: StockColumn[], key: ColumnKey, other: ColumnKey) {
  const next = [...columns];
  const first = next.findIndex(column => column.key === key);
  const second = next.findIndex(column => column.key === other);
  [next[first], next[second]] = [next[second], next[first]];
  return next;
}

export const checkWidth = 36;
export const detailWidth = 28;

export function columnLayout(columns: StockColumn[], viewport: number, selectable = true) {
  const visible = visibleColumns(columns);
  const leading = selectable ? checkWidth : 0;
  const total = visible.reduce((sum, column) => sum + column.width, leading + detailWidth);
  const extra = Math.max(0, viewport - total);
  const offsets = new Map<ColumnKey, { left?: number; right?: number }>();
  let left = leading;
  let right = detailWidth;
  // Reserve a usable scrolling lane if the chosen pins exceed the available space.
  if (total > viewport) {
    for (const column of visible) {
      if (column.freeze !== "left" || left + column.width + right + 160 > viewport) break;
      offsets.set(column.key, { left });
      left += column.width;
    }
    for (let index = visible.length - 1; index >= 0; index--) {
      const column = visible[index];
      if (column.freeze !== "right" || left + column.width + right + 160 > viewport) break;
      offsets.set(column.key, { right });
      right += column.width;
    }
  }
  return {
    total: total + extra,
    scrollPadding: { scrollPaddingLeft: left, scrollPaddingRight: right },
    columns: visible.map(column => ({
      ...column,
      size: column.width + extra * column.width / (total - leading - detailWidth),
      offset: offsets.get(column.key),
    })),
  };
}
