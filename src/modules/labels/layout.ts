import type { LabelField, LabelKey, LabelTemplate } from "./templates";
import type { LabelItem } from "./read";

export const pixelsPerMm = 96 / 25.4;
export const fontFamily = '"DM Sans", "Noto Sans SC", sans-serif';
type Measure = (text: string, fontSize: number) => number;
type Box = { x: number; y: number; width: number; height: number };

function origin(field: LabelField) {
  return { x: field.x ?? 4, y: field.y ?? Math.min(92, 4 + field.order * 15) };
}

// A freely positioned field ends where the next overlapping field or design
// element begins. The dimensions stored in the template are percentages.
function region(field: LabelField, template: LabelTemplate): Box {
  const { x, y } = origin(field);
  const width = Math.max(1, Math.min(94, 98 - x));
  const shapes = template.fields.filter(other => other.visible && other !== field)
    .map(other => ({ ...origin(other), width: 94 }));
  let bottom = 98;
  for (const other of [...shapes, ...template.elements]) {
    if (other.y > y + 1 && other.x < x + width && other.x + other.width > x) bottom = Math.min(bottom, other.y - 1);
  }
  const px = template.width * pixelsPerMm / 100;
  const py = template.height * pixelsPerMm / 100;
  return { x: x * px, y: y * py, width: width * px, height: Math.max(1, bottom - y) * py };
}

type TextBlock = { key: LabelKey; x: number; y: number; size: number; anchor: "start" | "middle" | "end"; lines: string[] };

function wrap(text: string, size: number, width: number, measure: Measure) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (line && measure(line + char, size) > width) {
        lines.push(line);
        line = char;
      } else line += char;
    }
    lines.push(line);
  }
  return lines;
}

function position(field: LabelField, box: Box, size: number, lines: string[]): TextBlock {
  const anchor = field.align === "left" ? "start" : field.align === "center" ? "middle" : "end";
  const offset = anchor === "start" ? 0 : anchor === "middle" ? box.width / 2 : box.width;
  return { key: field.key, x: box.x + offset, y: box.y, size, anchor, lines };
}

export function labelText(item: LabelItem, template: LabelTemplate, measure: Measure) {
  const fields = template.fields.filter(field => field.visible && item.values[field.key]);
  if (template.free) return fields.map(field => {
    const box = region(field, template);
    const text = item.values[field.key]!;
    let size = field.fontSize;
    let lines = wrap(text, size, box.width, measure);
    while (size > 1 && (lines.length * size * 1.2 > box.height || lines.some(line => measure(line, size) > box.width))) {
      size = Math.max(1, size - 0.5);
      lines = wrap(text, size, box.width, measure);
    }
    return position(field, box, size, lines);
  });

  const margin = 2 * pixelsPerMm;
  const width = template.width * pixelsPerMm - 2 * margin;
  const height = template.height * pixelsPerMm - 2 * margin;
  const gap = template.fieldGap * pixelsPerMm;
  // Preserve the hierarchy of the old stacked labels when a longer configuration
  // requires a smaller font and gap to keep the final line on the same page.
  let scale = 1;
  for (;;) {
    let y = margin;
    const blocks = fields.map(field => {
      const size = field.fontSize * scale;
      const lines = wrap(item.values[field.key]!, size, width, measure);
      const block = position(field, { x: margin, y, width, height }, size, lines);
      y += lines.length * size * 1.2 + gap * scale;
      return block;
    });
    const used = y - margin - gap * scale;
    if (used <= height || scale <= 0.1) return blocks;
    scale *= Math.min(0.95, height / used);
  }
}

// CODE128 needs a clear margin of at least ten narrow modules on both sides.
export function barPath(bits: string) {
  return Array.from(bits.matchAll(/1+/g), run => `M${10 + run.index} 0h${run[0].length}v1H${10 + run.index}Z`).join("");
}
