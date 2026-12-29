import { invalid, object, text, type Data } from "@/lib/trade";
import { digest } from "./access";
import { resourceFor, resources, type Resource } from "./resources";

export type Group = { resource: Resource; rows: unknown[] };
export type ImportSource = {
  groups: Group[]; mode: "insert" | "upsert"; key: string; fileName: string; fileSha256: string;
};

// Parse a CSV stream as records, not lines. Quoted notes may span lines, and
// text identifiers must keep leading zeros, including on spreadsheet exports.
export function parseCsv(value: string) {
  const rows: Data[] = [];
  let header: string[] | undefined;
  let columns: string[] = [];
  let cell = "";
  let quoted = false;
  let afterQuote = false;
  function finishCell() {
    columns.push(cell);
    if (columns.length > 256) invalid("CSV 列数过多");
    cell = "";
    afterQuote = false;
  }
  function finishRow() {
    finishCell();
    if (columns.some(item => item !== "")) {
      if (!header) {
        header = columns.map(name => name.trim());
        if (header.some(name => !name) || header.length !== new Set(header).size) invalid("CSV 表头存在空列或重复字段");
      } else {
        if (columns.length !== header.length) invalid(`CSV 第 ${rows.length + 2} 行列数与表头不符`);
        rows.push(Object.fromEntries(header.map((field, index) => [field, columns[index]])));
      }
    }
    columns = [];
  }
  const source = value.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (source[i + 1] === '"') { cell += ch; i++; }
      else { quoted = false; afterQuote = true; }
    } else if (ch === ",") finishCell();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      finishRow();
    } else if (ch === '"' && !cell && !afterQuote) quoted = true;
    else if (afterQuote || ch === '"') invalid(`CSV 第 ${rows.length + 2} 行引号格式不正确`);
    else cell += ch;
  }
  if (quoted) invalid("CSV 中的引号未闭合");
  if (cell || columns.length || afterQuote) finishRow();
  return rows;
}

function decode(value: unknown, key: string) {
  if (typeof value !== "string") return value;
  const source = value.trimStart();
  if (source.startsWith("{") || source.startsWith("[")) {
    try { return JSON.parse(source) as unknown; } catch { invalid("JSON 格式有误，请核对文件内容"); }
  }
  if (key === "all") invalid("CSV 文件须指定单个数据资源");
  return parseCsv(source);
}

function groupRows(key: string, value: unknown): Group[] {
  if (key !== "all") {
    const resource = resourceFor(key);
    if (!resource.importable) invalid("该资源为系统自动保留的历史记录");
    if (Array.isArray(value)) return [{ resource, rows: value }];
    if (!object(value)) invalid("无法识别数据内容");
    if (object(value.resources)) {
      const rows = value.resources[key];
      if (!Array.isArray(rows)) invalid(`数据包内没有${resource.label}记录`);
      return [{ resource, rows }];
    }
    return [{ resource, rows: Array.isArray(value.records) ? value.records : [value] }];
  }
  if (!object(value)) invalid("多资源导入请使用 JSON 数据包");
  const bundle = object(value.resources) ? value.resources : value;
  const unknown = Object.keys(bundle).filter(name => !resources.some(r => r.key === name));
  if (unknown.length) invalid(`未知数据资源 ${unknown.slice(0, 5).join("、")}`);
  const groups: Group[] = [];
  for (const resource of resources) {
    if (!Object.hasOwn(bundle, resource.key)) continue;
    const rows = bundle[resource.key];
    if (!Array.isArray(rows)) invalid(`${resource.label}应为记录数组`);
    if (rows.length) groups.push({ resource, rows });
  }
  return groups;
}

export function importSource(input: Data): ImportSource {
  const key = text(input.resource) || "all";
  const mode = input.mode ?? "insert";
  if (mode !== "insert" && mode !== "upsert") invalid("请选择有效的导入模式");
  const fileName = text(input.fileName).split(/[\\/]/).pop() || "data.json";
  if (fileName.length > 255 || /\p{Cc}/u.test(fileName)) invalid("文件名无效");
  const groups = groupRows(key, decode(input.content, key));
  const count = groups.reduce((n, group) => n + group.rows.length, 0);
  if (!count) invalid("文件内没有可校验的记录");
  if (count > 100_000) invalid("单次最多导入 100,000 条记录，请拆分文件");
  const fileSha256 = digest(typeof input.content === "string" ? input.content : JSON.stringify(input.content));
  return { key, mode, groups, fileName, fileSha256 };
}
