import { randomUUID } from "node:crypto";
import ExcelJS, { type CellValue, type Worksheet, type Style } from "exceljs";
import type { ICellData, IRange, IStyleData, IWorksheetData } from "@univerjs/core";
import { OperationError } from "@/lib/operation";
import { invalid, object } from "@/lib/trade";
import { address, limits, rowsOf, type Snapshot } from "./model";
import { blankBook, validateRange, validateSnapshot } from "./validate";
import { inspectPackage, rangeFor } from "./xlsx-inspection";
import { exportStyle, importStyle } from "./xlsx-styles";

const filterKey = "SHEET_FILTER_PLUGIN";
const formattingKey = "SHEET_CONDITIONAL_FORMATTING_PLUGIN";
type Warnings = Set<string>;

function localFormula(formula: string, warnings: Warnings) {
  if (/\[[^\]]+\].*?!|\|.*?!|\b(WEBSERVICE|HYPERLINK|IMPORTDATA|IMPORTXML|IMPORTRANGE|IMPORTHTML|RTD|CALL|REGISTER\.ID)\s*\(/i.test(formula)) {
    warnings.add("外部链接及外部数据公式只保留已有结果");
    return;
  }
  return formula.replace(/^=/, "");
}

function readValue(value: CellValue, date1904: boolean, warnings: Warnings): ICellData {
  if (value == null) return {};
  if (typeof value === "number") return { v: value, t: 2 };
  if (typeof value === "boolean") return { v: value, t: 3 };
  if (typeof value === "string") return { v: value, t: 4 };
  if (value instanceof Date) return { v: value.valueOf() / 86_400_000 + (date1904 ? 24107 : 25569), t: 2 };
  if ("error" in value) return { v: value.error, t: 4 };
  if ("richText" in value) {
    warnings.add("单元格内分段字体已合并为普通文字");
    return { v: value.richText.map(part => part.text).join(""), t: 4 };
  }
  if ("hyperlink" in value) return { v: value.text, t: 4 };
  return readValue(value.result, date1904, warnings);
}

function textRange(box: IRange) {
  return address({ row: box.startRow, col: box.startColumn }) + ":" + address({ row: box.endRow, col: box.endColumn });
}

function readRules(source: Worksheet, warnings: Warnings) {
  type Rule = { type: string; priority: number; formulae?: string[]; style?: Partial<Style> };
  const formats = (source as Worksheet & { conditionalFormattings?: { ref: string; rules: Rule[] }[] }).conditionalFormattings;
  const rules = [];
  for (const format of formats ?? []) {
    let ranges: IRange[];
    try { ranges = format.ref.trim().split(/\s+/).map(rangeFor); }
    catch { warnings.add("超出工作表范围的条件格式已跳过"); continue; }
    const area = ranges.reduce((n, box) => n + (box.endRow - box.startRow + 1) * (box.endColumn - box.startColumn + 1), 0);
    for (const rule of format.rules) {
      const type = rule.type === "expression" ? "formula" : rule.type;
      const value = type === "formula" ? localFormula(rule.formulae?.[0] ?? "", warnings) : undefined;
      if (rules.length >= 200 || area > 300_000 || (!value && !["duplicateValues", "uniqueValues"].includes(type))) {
        warnings.add("部分高级条件格式仅在原件中保留");
        continue;
      }
      rules.push({ ranges, cfId: randomUUID(), stopIfTrue: false,
        rule: { type: "highlightCell", subType: type, style: importStyle(rule.style), value } });
    }
  }
  return rules;
}

function readSheet(source: Worksheet, id: string, date1904: boolean, warnings: Warnings,
  styleId: (style: Partial<Style>) => string | undefined): Partial<IWorksheetData> {
  const view = source.views?.[0];
  const xSplit = view?.state === "frozen" ? view.xSplit || 0 : 0;
  const ySplit = view?.state === "frozen" ? view.ySplit || 0 : 0;
  const rows = Math.max(1000, source.rowCount, ySplit + 1);
  const columns = Math.max(26, source.columnCount, xSplit + 1);
  const sheet: Partial<IWorksheetData> = { id, name: source.name, rowCount: rows, columnCount: columns,
    hidden: source.state && source.state !== "visible" ? 1 : 0, defaultRowHeight: 26, defaultColumnWidth: 112,
    freeze: { xSplit, ySplit, startRow: ySplit || -1, startColumn: xSplit || -1 }, showGridlines: view?.showGridLines === false ? 0 : 1,
    rowData: {}, columnData: {}, cellData: {}, mergeData: (source.model.merges ?? []).map(rangeFor) };
  for (const [index, column] of (source.columns ?? []).slice(0, columns).entries()) {
    const s = styleId(column.style ?? {});
    if (column.width || column.hidden || s) sheet.columnData![index] = {
      w: column.width ? Math.round(column.width * 7 + 5) : undefined, hd: column.hidden ? 1 : 0, s };
  }
  source.eachRow({ includeEmpty: false }, (row, r) => {
    const s = styleId(row);
    if (row.height || row.hidden || s) sheet.rowData![r - 1] = { h: row.height ? row.height * 4 / 3 : undefined,
      hd: row.hidden && !source.autoFilter ? 1 : 0, s };
    row.eachCell({ includeEmpty: false }, (cell, c) => {
      const data = cell.type === ExcelJS.ValueType.Merge ? {} : readValue(cell.value, date1904, warnings);
      const formula = cell.type === ExcelJS.ValueType.Formula && cell.formula ? localFormula(cell.formula, warnings) : undefined;
      if (formula) data.f = "=" + formula;
      const style = styleId(cell.style);
      if (style) data.s = style;
      if (Object.keys(data).length) (sheet.cellData![r - 1] ??= {})[c - 1] = data;
    });
  });
  return sheet;
}

export async function importExcel(bytes: Buffer, name: string) {
  try {
    const { warnings, grid } = await inspectPackage(bytes);
    const excel = new ExcelJS.Workbook();
    await excel.xlsx.load(grid, { ignoreNodes: ["dataValidations", "drawing", "tableParts", "hyperlinks"] });
    const snapshot: Snapshot = { ...blankBook(name), sheets: {}, sheetOrder: [], resources: [],
      dateSystem: (excel.properties.date1904 ? "date1904" : "date1900") as Snapshot["dateSystem"] };
    const identifiers = new Map<string, string>();
    const filters: Record<string, unknown> = {};
    const formatting: Record<string, unknown> = {};
    function styleId(style: Partial<Style>) {
      const data = importStyle(style);
      const key = JSON.stringify(data);
      if (key === "{}") return;
      const existing = identifiers.get(key);
      if (existing) return existing;
      const id = "style" + identifiers.size;
      identifiers.set(key, id);
      snapshot.styles[id] = data;
      return id;
    }
    for (const sheet of excel.worksheets) {
      const id = randomUUID();
      snapshot.sheetOrder.push(id);
      snapshot.sheets[id] = readSheet(sheet, id, !!excel.properties.date1904, warnings, styleId);
      if (typeof sheet.autoFilter === "string") {
        try { filters[id] = { ref: rangeFor(sheet.autoFilter) }; }
        catch { warnings.add("超出工作表范围的筛选区域已跳过"); }
      }
      const rules = readRules(sheet, warnings);
      if (rules.length) formatting[id] = rules;
    }
    if (Object.keys(filters).length) snapshot.resources!.push({ name: filterKey, data: JSON.stringify(filters) });
    if (Object.keys(formatting).length) snapshot.resources!.push({ name: formattingKey, data: JSON.stringify(formatting) });
    return { snapshot: validateSnapshot(snapshot), warnings: [...warnings] };
  } catch (error) {
    if (error instanceof OperationError) throw error;
    invalid("无法解析此 Excel 文件，请在 Excel 或 WPS 中另存为 .xlsx 后重试");
  }
}

function writeValue(cell: ICellData, warnings: Warnings): CellValue {
  const value = cell.v ?? cell.p?.body?.dataStream?.replace(/\r?\n$/, "") ?? undefined;
  if (cell.f) {
    const formula = localFormula(cell.f, warnings);
    if (formula) return { formula, result: value };
  }
  if (cell.si && !cell.f) warnings.add("部分共享公式已按当前结果导出");
  return cell.t === 3 && value != null ? !!value : value;
}

function writeResources(book: Snapshot, sheet: Worksheet, id: string, warnings: Warnings) {
  for (const resource of book.resources ?? []) {
    if (![filterKey, formattingKey].includes(resource.name) || !resource.data) continue;
    try {
      const data = JSON.parse(resource.data)?.[id];
      if (!data) continue;
      if (resource.name === filterKey) {
        sheet.autoFilter = textRange(validateRange(data.ref, limits.rows, limits.columns));
        if (data.filterColumns?.length) warnings.add("导出后请重新筛选数据");
        continue;
      }
      let priority = 0;
      for (const item of data) {
        const rule = item.rule;
        const ranges = (item.ranges as unknown[]).map(box => validateRange(box, limits.rows, limits.columns));
        for (const box of ranges) {
          const ref = textRange(box);
          const first = ref.split(":")[0];
          const absolute = ref.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
          let formula: string | undefined;
          if (rule.subType === "formula" && typeof rule.value === "string") formula = localFormula(rule.value, warnings);
          if (["duplicateValues", "uniqueValues"].includes(rule.subType)) {
            formula = `COUNTIF(${absolute},${first})${rule.subType === "uniqueValues" ? "=1" : ">1"}`;
          }
          if (formula) sheet.addConditionalFormatting({ ref, rules: [{ type: "expression", priority: ++priority,
            formulae: [formula], style: exportStyle(rule.style) }] });
          else warnings.add("部分高级条件格式未导出");
        }
      }
    } catch { warnings.add("部分筛选或条件格式未能完整导出"); }
  }
}

export async function exportExcel(snapshot: Snapshot) {
  const output = new ExcelJS.Workbook();
  output.properties.date1904 = snapshot.dateSystem === "date1904";
  output.calcProperties.fullCalcOnLoad = true;
  const warnings = new Set<string>();
  const style = (key?: IStyleData | string | null) => exportStyle(typeof key === "string" ? snapshot.styles?.[key] : key);
  for (const id of snapshot.sheetOrder) {
    const data = snapshot.sheets[id];
    const sheet = output.addWorksheet(data.name, { state: data.hidden ? "hidden" : "visible" });
    const { xSplit = 0, ySplit = 0 } = data.freeze ?? {};
    const showGridLines = data.showGridlines !== 0;
    sheet.views = xSplit || ySplit ? [{ state: "frozen", xSplit, ySplit, showGridLines }] : [{ state: "normal", showGridLines }];
    for (const [key, definition] of Object.entries(data.columnData ?? {})) {
      const col = sheet.getColumn(Number(key) + 1);
      if (!object(definition)) continue;
      if (typeof definition.w === "number") col.width = Math.max(0.2, (definition.w - 5) / 7);
      col.hidden = !!definition.hd;
      if (definition.s) col.style = style(definition.s as IStyleData | string);
    }
    for (const [key, definition] of Object.entries(data.rowData ?? {})) {
      const row = sheet.getRow(Number(key) + 1);
      if (!object(definition)) continue;
      if (typeof definition.h === "number") row.height = definition.h * 0.75;
      row.hidden = !!definition.hd;
      if (definition.s) Object.assign(row, style(definition.s as IStyleData | string));
    }
    for (const [r, row] of Object.entries(rowsOf(data))) {
      for (const [c, cell] of Object.entries(row)) {
        const dest = sheet.getCell(Number(r) + 1, Number(c) + 1);
        dest.value = writeValue(cell, warnings);
        if (cell.s) dest.style = style(cell.s);
      }
    }
    for (const box of data.mergeData ?? []) sheet.mergeCellsWithoutStyle(textRange(box));
    writeResources(snapshot, sheet, id, warnings);
  }
  return { bytes: Buffer.from(await output.xlsx.writeBuffer()), warnings: [...warnings] };
}
