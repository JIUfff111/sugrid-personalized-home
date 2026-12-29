import JSZip from "jszip";
import { SaxesParser } from "saxes";
import { fromBuffer, type Entry, type ZipFile } from "yauzl";
import { invalid } from "@/lib/trade";
import { limits, parseAddress } from "./model";
import { tooLarge, validateRange } from "./validate";

export function rangeFor(label: string) {
  const [first, last = first, extra] = label.split(":");
  const start = parseAddress(first);
  const end = parseAddress(last);
  if (!start || !end || extra !== undefined) invalid("Excel 中包含无法识别的单元格地址");
  if (end.row >= limits.rows || end.col >= limits.columns) tooLarge("工作表超出 50000 行或 512 列，请拆分后重试");
  return validateRange({ startRow: start.row, startColumn: start.col, endRow: end.row, endColumn: end.col }, limits.rows, limits.columns);
}

function open(bytes: Buffer) {
  return new Promise<ZipFile>((resolve, reject) => {
    fromBuffer(bytes, { lazyEntries: true, autoClose: false, strictFileNames: true }, (err, zip) => err ? reject(err) : resolve(zip));
  });
}

function readEntry(zip: ZipFile, item: Entry) {
  return new Promise<Buffer>((resolve, reject) => {
    zip.openReadStream(item, (error, stream) => {
      if (error) return reject(error);
      const parts: Buffer[] = [];
      let count = 0;
      stream.on("data", (part: Buffer) => {
        count += part.length;
        if (count > item.uncompressedSize) stream.destroy(new Error("Invalid XLSX size"));
        else parts.push(part);
      });
      stream.once("error", reject);
      stream.once("end", () => resolve(Buffer.concat(parts)));
    });
  });
}

type Inspection = { used: number; sheets: number; warnings: Set<string> };

function inspectXml(name: string, data: Buffer, info: Inspection) {
  const parser = new SaxesParser();
  let merges = 0;
  let area = 0;
  const sheet = /^xl\/worksheets\/[^/]+\.xml$/i.test(name);
  if (sheet && ++info.sheets > limits.sheets) tooLarge("每份工作簿最多 50 张工作表");
  parser.on("doctype", () => invalid("请用 Excel 或 WPS 重新另存为 .xlsx 文件"));
  parser.on("opentag", tag => {
    const key = tag.name.split(":").at(-1);
    const attr = tag.attributes;
    if (key === "workbookProtection" || key === "sheetProtection") invalid("请先在源文件中解除工作簿或工作表保护后再导入");
    if (key === "definedName") info.warnings.add("命名范围和打印设置请在原件中核对");
    if (!sheet) return;
    if (key === "row" && (!/^\d+$/.test(attr.r) || Number(attr.r) > limits.rows)) tooLarge("工作表行号超出允许范围");
    if (key === "c") {
      if (++info.used > limits.used) tooLarge("工作簿超过 15 万个已用单元格");
      const cell = parseAddress(attr.r);
      if (!cell || cell.row >= limits.rows || cell.col >= limits.columns) tooLarge("工作表有效范围超过 50000 行或 512 列");
    }
    if (key === "mergeCell") {
      const region = rangeFor(attr.ref);
      area += (region.endRow - region.startRow + 1) * (region.endColumn - region.startColumn + 1);
      if (++merges > limits.merges || area > limits.used) tooLarge("合并区域过多，请在源文件里缩小范围");
    }
    if (key === "col" && Number(attr.max) > 16384) invalid("工作表列格式无效");
    if (key === "dataValidation" || key === "drawing" || key === "pivotTableParts") info.warnings.add("数据验证、图表及绘图对象仅在原件中保留");
    if (key === "filterColumn") info.warnings.add("已保留筛选区域，具体筛选条件请重新设置");
  });
  parser.write(data.toString("utf8")).close();
}

// Inspect the uncompressed XML before allocating ExcelJS rows or merge ranges.
export async function inspectPackage(bytes: Buffer) {
  if (!bytes.length || bytes.length > limits.file) tooLarge("请选择 15 MB 以内的非空 .xlsx 文件");
  const zip = await open(bytes);
  const info: Inspection = { used: 0, sheets: 0, warnings: new Set() };
  const grid = new JSZip();
  const seen = new Set<string>();
  let total = 0;
  async function inspect(item: Entry) {
    const key = item.fileName.toLowerCase();
    if (seen.has(key) || item.isEncrypted()) invalid("文件含重复项目或已加密，请重新另存为 .xlsx");
    seen.add(key);
    if (key.endsWith("vbaproject.bin")) invalid("请选择不含宏的 .xlsx 文件");
    total += item.uncompressedSize;
    if (total > 64 * 1024 * 1024 || item.uncompressedSize > 24 * 1024 * 1024) tooLarge("Excel 解压后内容过大，请拆分后重试");
    if (!key.endsWith(".xml") && !key.endsWith(".rels")) return;
    const data = await readEntry(zip, item);
    inspectXml(key, data, info);
    // Avoid expanding named areas such as A:A into a million individual cell objects.
    if (key === "xl/workbook.xml") {
      const xml = data.toString("utf8").replace(/<definedNames\b[^>]*>[\s\S]*?<\/definedNames\s*>/g, "");
      if (/<definedName\b/.test(xml)) invalid("命名范围格式无法读取，请另存为 .xlsx 后重试");
      grid.file(item.fileName, xml);
    } else if (/^(?:\[content_types\]\.xml|_rels\/\.rels|xl\/(?:_rels\/workbook\.xml\.rels|(?:styles|sharedstrings)\.xml|worksheets\/sheet\d+\.xml|theme\/theme\d+\.xml))$/.test(key)) {
      grid.file(item.fileName, data);
    }
  }
  try {
    if (zip.entryCount > 4096) tooLarge("Excel 文件内部项目过多");
    await new Promise<void>((resolve, reject) => {
      zip.once("error", reject);
      zip.once("end", resolve);
      zip.on("entry", item => { inspect(item).then(() => zip.readEntry(), reject); });
      zip.readEntry();
    });
    if (!seen.has("xl/workbook.xml") || !info.sheets) invalid("未找到有效的 Excel 工作表");
    return { warnings: info.warnings, grid: await grid.generateAsync({ type: "arraybuffer" }) };
  } finally {
    zip.close();
  }
}
