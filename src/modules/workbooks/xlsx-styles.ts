import type { IStyleData } from "@univerjs/core";
import type { BorderStyle, Color, Style } from "exceljs";

const borders: (BorderStyle | undefined)[] = [undefined, "thin", "hair", "dotted", "dashed", "dashDot", "dashDotDot", "double",
  "medium", "mediumDashed", "mediumDashDot", "mediumDashDotDot", "slantDashDot", "thick"];
const sides = [["left", "l"], ["top", "t"], ["right", "r"], ["bottom", "b"]] as const;
const horizontal = [undefined, "left", "center", "right", "justify", "justify", "distributed"] as const;
const vertical = [undefined, "top", "middle", "bottom"] as const;

function rgb(color?: Partial<Color>) {
  const hex = color?.argb?.slice(-6);
  if (hex && /^[\da-f]{6}$/i.test(hex)) return { rgb: "#" + hex };
}
function argb(color?: string | null | void) {
  const hex = color?.replace(/^#/, "");
  if (hex && /^[\da-f]{6}$/i.test(hex)) return { argb: "FF" + hex.toUpperCase() };
}

export function importStyle(source: Partial<Style> = {}): IStyleData {
  const result: IStyleData = {};
  const { font, fill, alignment, numFmt, border } = source;
  if (font?.name) result.ff = font.name;
  if (font?.size) result.fs = font.size;
  if (font?.bold) result.bl = 1;
  if (font?.italic) result.it = 1;
  if (font?.strike) result.st = { s: 1 };
  if (font?.underline) result.ul = { s: 1 };
  if (font?.color) result.cl = rgb(font.color);
  if (fill?.type === "pattern" && fill.pattern === "solid") result.bg = rgb(fill.fgColor);
  if (numFmt && numFmt.toLowerCase() !== "general") result.n = { pattern: numFmt };
  if (alignment?.wrapText) result.tb = 3;
  if (alignment?.horizontal) {
    const code = horizontal.findIndex(value => value === alignment.horizontal);
    if (code > 0) result.ht = code;
  }
  if (alignment?.vertical) {
    const code = vertical.findIndex(value => value === alignment.vertical);
    if (code > 0) result.vt = code;
  }
  if (typeof alignment?.textRotation === "number") result.tr = { a: alignment.textRotation };
  for (const [side, key] of sides) {
    const definition = border?.[side];
    const style = borders.indexOf(definition?.style);
    if (style > 0) (result.bd ??= {})[key] = { s: style, cl: rgb(definition?.color) ?? { rgb: "#000000" } };
  }
  return result;
}

export function exportStyle(style?: IStyleData | null | void): Partial<Style> {
  if (!style) return {};
  const result: Partial<Style> = {};
  const { ff, fs, bl, it, st, ul, cl, bg, ht, vt, tb, tr, n } = style;
  if (ff || fs || bl || it || st || ul || cl) {
    result.font = { name: ff ?? undefined, size: fs ?? undefined, bold: !!bl, italic: !!it,
      strike: !!st?.s, underline: !!ul?.s, color: argb(cl?.rgb) };
  }
  const color = argb(bg?.rgb);
  if (color) result.fill = { type: "pattern", pattern: "solid", fgColor: color };
  if (ht || vt || tb || tr) result.alignment = { horizontal: horizontal[ht ?? 0], vertical: vertical[vt ?? 0],
    wrapText: tb === 3, textRotation: tr?.a };
  if (n?.pattern) result.numFmt = n.pattern;
  for (const [side, key] of sides) {
    const line = style.bd?.[key];
    const stroke = borders[line?.s ?? 0];
    if (stroke) (result.border ??= {})[side] = { style: stroke, color: argb(line?.cl.rgb) };
  }
  return result;
}
