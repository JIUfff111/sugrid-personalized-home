import { randomUUID } from "node:crypto";
import type { IRange } from "@univerjs/core";
import { OperationError } from "@/lib/operation";
import { inputText, invalid, object, text, type Data } from "@/lib/trade";
import { cellAt, limits, parseAddress, rowsOf, type Location, type Snapshot, type Value } from "./model";

export function tooLarge(message: string): never {
  throw new OperationError(message, 413, "WORKBOOK_TOO_LARGE");
}

export function bookName(value: unknown) {
  const name = inputText(value, "工作簿名称", 120);
  if (!name || [...name].some(char => char < " " || char === "\x7f")) invalid("请填写有效的工作簿名称");
  return name;
}

export function category(value: unknown) {
  if (value !== "daily" && value !== "after-sales") invalid("请选择工作簿分类");
  return value;
}

export function versionOf(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 1) invalid("工作簿版本无效");
  return Number(value);
}

export function identifier(value: unknown, label: string) {
  const id = text(value);
  if (!id || id.length > 200 || Object.hasOwn(Object.prototype, id) || id === "prototype") invalid(label + "无效");
  return id;
}

export function blankBook(name: string): Snapshot {
  const sheetId = randomUUID();
  return {
    id: randomUUID(), name, appVersion: "1.6.2", locale: "zhCN" as Snapshot["locale"], styles: {}, sheetOrder: [sheetId],
    sheets: { [sheetId]: { id: sheetId, name: "工作表1", rowCount: 1000, columnCount: 26,
      defaultRowHeight: 26, defaultColumnWidth: 112, cellData: {} } },
  };
}

function between(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max;
}

function axis(key: string, length: number) {
  if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length) invalid("单元格位置超出工作表范围");
}

export function validateRange(raw: unknown, rows: number, columns: number): IRange {
  if (!object(raw) || !between(raw.startRow, 0, rows - 1) || !between(raw.endRow, raw.startRow, rows - 1)
    || !between(raw.startColumn, 0, columns - 1) || !between(raw.endColumn, raw.startColumn, columns - 1)) {
    invalid("表格区域越界，请检查行列范围");
  }
  return { startRow: raw.startRow, endRow: raw.endRow, startColumn: raw.startColumn, endColumn: raw.endColumn };
}

function mergedRanges(sheet: Data, rows: number, cols: number) {
  if (sheet.mergeData === undefined) return;
  if (!Array.isArray(sheet.mergeData) || sheet.mergeData.length > limits.merges) invalid("合并区域格式或数量无效");
  const occupied = new Set<number>();
  for (const raw of sheet.mergeData) {
    const box = validateRange(raw, rows, cols);
    for (let r = box.startRow; r <= box.endRow; r++) {
      for (let c = box.startColumn; c <= box.endColumn; c++) {
        const index = r * cols + c;
        if (occupied.has(index)) invalid("合并区域互相重叠");
        occupied.add(index);
        if (occupied.size > limits.used) tooLarge("合并范围过大，请拆分工作表");
      }
    }
  }
}

export function cellValue(value: unknown): Value {
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (typeof value !== "string" || value.length > limits.text) invalid("单元格须为文字、数字、布尔值或空值，文字最多 32767 个字符");
  return value;
}

function validateSheet(sheet: Data) {
  const { rowCount, columnCount, cellData = {} } = sheet;
  if (!between(rowCount, 1, limits.rows) || !between(columnCount, 1, limits.columns)) invalid("工作表最多 50000 行、512 列");
  if (!object(cellData)) invalid("工作表内容格式不正确");
  for (const [axisData, count] of [[sheet.rowData, rowCount], [sheet.columnData, columnCount]] as const) {
    if (axisData === undefined) continue;
    if (!object(axisData)) invalid("行列设置无效");
    for (const index of Object.keys(axisData)) axis(index, count);
  }
  mergedRanges(sheet, rowCount, columnCount);
  let used = 0;
  for (const [rowIndex, cells] of Object.entries(cellData)) {
    axis(rowIndex, rowCount);
    if (!object(cells)) invalid("工作表行格式不正确");
    for (const [columnIndex, raw] of Object.entries(cells)) {
      axis(columnIndex, columnCount);
      if (!object(raw)) invalid("单元格格式不正确");
      if (raw.v !== undefined) cellValue(raw.v);
      if (raw.f != null && typeof raw.f !== "string") invalid("单元格公式格式不正确");
      used++;
    }
  }
  return used;
}

export function validateSnapshot(raw: unknown): Snapshot {
  if (!object(raw) || !object(raw.sheets) || !Array.isArray(raw.sheetOrder)) invalid("无法识别工作簿内容");
  identifier(raw.id, "工作簿标识");
  const order = raw.sheetOrder;
  if (!order.length || order.length > limits.sheets || new Set(order).size !== order.length || Object.keys(raw.sheets).length !== order.length) {
    invalid("工作簿须包含 1 至 50 张工作表，且顺序有效");
  }
  if (Buffer.byteLength(JSON.stringify(raw)) > limits.snapshot) tooLarge("工作簿内容超过 12 MB，请拆分后再保存");
  if (raw.resources !== undefined && (!Array.isArray(raw.resources) || raw.resources.some(resource =>
    !object(resource) || typeof resource.name !== "string" || typeof resource.data !== "string"))) invalid("工作簿附加数据无效");
  if (raw.styles !== undefined && !object(raw.styles)) invalid("工作簿样式无效");
  const names = new Set<string>();
  let used = 0;
  for (const key of order) {
    const id = identifier(key, "工作表标识");
    const sheet = raw.sheets[id];
    if (key !== id || !Object.hasOwn(raw.sheets, id) || !object(sheet) || sheet.id !== id) invalid("工作表标识不一致");
    const name = text(sheet.name).toLowerCase();
    if (!name || name.length > 31 || /[\\/?*:[\]]/.test(name) || names.has(name)) invalid("工作表名称无效或重复");
    names.add(name);
    used += validateSheet(sheet);
    if (used > limits.used) tooLarge("工作簿最多包含 15 万个已用单元格");
  }
  return raw as unknown as Snapshot;
}

export function location(body: Data): Location {
  if (!between(body.row, 0, limits.rows - 1) || !between(body.col, 0, limits.columns - 1)) invalid("单元格位置无效");
  return { sheetId: identifier(body.sheetId, "工作表标识"), row: body.row, col: body.col };
}

function hasRules(raw: unknown): boolean {
  if (!raw) return false;
  if (Array.isArray(raw)) return raw.length > 0;
  return !object(raw) || Object.values(raw).some(hasRules);
}

function restricted(snapshot: Snapshot, point: Location) {
  for (const { name, data } of snapshot.resources ?? []) {
    if (!name.includes("PROTECTION") && name !== "SHEET_DATA_VALIDATION_PLUGIN") continue;
    if (!data.trim()) continue;
    try {
      const rules = JSON.parse(data);
      if (!hasRules(rules)) continue;
      const scoped = rules?.[snapshot.id] ?? rules;
      if (!object(scoped)) return true;
      const settings = scoped[point.sheetId];
      if (!hasRules(settings)) continue;
      if (name !== "SHEET_RANGE_PROTECTION_PLUGIN" || !Array.isArray(settings)) return true;
      for (const rule of settings) {
        if (!Array.isArray(rule?.ranges) || rule.ranges.some((range: unknown) =>
          covers(validateRange(range, limits.rows, limits.columns), point))) return true;
      }
    } catch { return true; }
  }
  return false;
}

function covers(range: IRange, point: Location) {
  return point.row >= range.startRow && point.row <= range.endRow && point.col >= range.startColumn && point.col <= range.endColumn;
}

export function editableCell(snapshot: Snapshot, point: Location) {
  const sheet = snapshot.sheets[point.sheetId];
  if (!sheet || point.row >= (sheet.rowCount ?? 0) || point.col >= (sheet.columnCount ?? 0)) invalid("工作表或单元格位置无效");
  const cell = cellAt(snapshot, point);
  const special = cell && Object.entries(cell).some(([key, value]) => !["v", "s", "t"].includes(key) && value != null);
  const spill = Object.values(rowsOf(sheet)).some(row => Object.values(row).some(data => {
    if (!data.ref) return false;
    const [start, end] = data.ref.split(":").map(parseAddress);
    return start && end && point.row >= start.row && point.row <= end.row && point.col >= start.col && point.col <= end.col;
  }));
  if (special || spill || sheet.mergeData?.some(box => covers(box, point)) || restricted(snapshot, point)) {
    throw new OperationError("此位置含公式、合并或保护设置，请使用整表操作查看可编辑范围", 422, "WORKBOOK_CELL_UNSUPPORTED");
  }
  return cell;
}
