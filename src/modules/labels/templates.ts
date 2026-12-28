export const fieldKeys = ["product", "config", "sn", "purchasePrice", "supplier", "inboundDate", "itemNumber"] as const;
export type LabelKey = typeof fieldKeys[number];
export type LabelField = {
  key: LabelKey; visible: boolean; order: number; fontSize: number;
  align: "left" | "center" | "right"; x?: number; y?: number;
};
type Rectangle = { x: number; y: number; width: number; height: number };
type Divider = Rectangle & { type: "line"; color: string; thickness: number; pattern: "solid" | "dashed" | "dotted" };
type Barcode = Rectangle & {
  type: "barcode"; key: LabelKey; foreground: string; background: string; showText: boolean; fontSize: number;
};
export type LabelTemplate = {
  id: string; name: string; width: number; height: number; fieldGap: number;
  free: boolean; fields: LabelField[]; elements: Array<Divider | Barcode>;
};
export type TemplateRow = {
  id: string; name: string; width: number; height: number; orientation: string; fields: string; isDefault: number;
  updatedAt: string;
};
type ElementStyle = {
  stroke?: string; strokeWidth?: number; lineStyle?: Divider["pattern"];
  foreground?: string; background?: string; fontSize?: number; showText?: boolean;
};
export type LabelElement = Rectangle & { id: string; style: ElementStyle } & (
  { type: "line" } | { type: "barcode"; contentKey: LabelKey }
);
export type LabelDesign = {
  id: string; templateName: string; width: number; height: number; orientation: "portrait" | "landscape";
  layoutMode: "flow" | "free"; fieldGap: number; fields: LabelField[]; elements: LabelElement[];
  isDefault: boolean; updatedAt: string;
};

const hiddenNumber: LabelField = { key: "itemNumber", visible: false, order: 6, fontSize: 8, align: "left", x: 4, y: 96 };

// An empty installation can print before its first template is saved. Reading a
// migrated database must never change its template rows or their timestamps.
export const builtIn: LabelDesign = {
  id: "builtin-inventory", templateName: "默认库存标签", width: 60, height: 40, fieldGap: 1, layoutMode: "free",
  orientation: "landscape", isDefault: true, updatedAt: "",
  fields: [
    { key: "product", visible: true, order: 0, fontSize: 14, align: "left", x: 3, y: 4 },
    { key: "config", visible: true, order: 1, fontSize: 13, align: "left", x: 5, y: 22 },
    { key: "sn", visible: false, order: 2, fontSize: 8, align: "left", x: 4, y: 34 },
    { key: "purchasePrice", visible: false, order: 3, fontSize: 8, align: "left", x: 4, y: 49 },
    { key: "supplier", visible: false, order: 4, fontSize: 8, align: "left", x: 4, y: 64 },
    { key: "inboundDate", visible: true, order: 5, fontSize: 12, align: "left", x: 3, y: 82 },
    hiddenNumber,
  ],
  elements: [
    { id: "divider", type: "line", x: 2, y: 16, width: 96, height: 1, style: { stroke: "#111111", strokeWidth: 1.25, lineStyle: "solid" } },
    { id: "serial", type: "barcode", contentKey: "sn", x: 8, y: 42, width: 84, height: 31,
      style: { foreground: "#000000", background: "#ffffff", showText: true, fontSize: 9 } },
  ],
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && value >= min && value <= max;
}

function isKey(value: unknown): value is LabelKey {
  return fieldKeys.some(key => key === value);
}

function readFields(raw: unknown) {
  if (!Array.isArray(raw) || (raw.length !== 6 && raw.length !== 7)) return;
  const fields: LabelField[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return;
    const { key, visible, order, fontSize, align, x, y } = entry;
    if (!isKey(key) || typeof visible !== "boolean" || !within(order, 0, raw.length - 1) || !Number.isInteger(order)
      || !within(fontSize, 6, 24) || !Number.isInteger(fontSize) || (align !== "left" && align !== "center" && align !== "right")) return;
    const field: LabelField = { key, visible, order, fontSize, align };
    if (x !== undefined || y !== undefined) {
      if (!within(x, 0, 100) || !within(y, 0, 100)) return;
      field.x = x;
      field.y = y;
    }
    fields.push(field);
  }
  if (fields.length === 6) fields.push(hiddenNumber);
  if (new Set(fields.map(field => field.key)).size !== 7 || new Set(fields.map(field => field.order)).size !== 7) return;
  return fields.sort((a, b) => a.order - b.order);
}

function validStyle(value: unknown): value is ElementStyle {
  if (!isRecord(value)) return false;
  for (const color of [value.stroke, value.foreground, value.background]) {
    if (color === undefined) continue;
    if (typeof color !== "string" || color.length > 32 || !/^(?:#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d.,%\s]+\))$/i.test(color)) return false;
  }
  return (value.strokeWidth === undefined || within(value.strokeWidth, 0.25, 12))
    && (value.lineStyle === undefined || value.lineStyle === "solid" || value.lineStyle === "dashed" || value.lineStyle === "dotted")
    && (value.showText === undefined || typeof value.showText === "boolean")
    && (value.fontSize === undefined || within(value.fontSize, 6, 24));
}

function readElements(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 100) return;
  const elements: LabelElement[] = [];
  const seen = new Set<string>();
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) return;
    const id = typeof item.id === "string" ? item.id.trim() : `element-${index + 1}`;
    if (!id || id.length > 64 || seen.has(id)) return;
    seen.add(id);
    const { type, x, y, width, height } = item;
    if (!within(x, 0, 100) || !within(y, 0, 100) || !within(width, 0.1, 100) || !within(height, 0.1, 100)
      || x + width > 100 || y + height > 100) return;
    const style = item.style ?? {};
    if (!validStyle(style)) return;
    const content = isRecord(item.content) ? item.content : {};
    const key = item.contentKey ?? item.dataKey ?? item.bindKey ?? content.field ?? content.key;
    if (type === "line") {
      if (key !== undefined) return;
      elements.push({ id, type, x, y, width, height, style });
    } else if (type === "barcode") {
      if (!isKey(key)) return;
      elements.push({ id, type, contentKey: key, x, y, width, height, style });
    } else return;
  }
  return elements;
}

export function designFrom(input: Record<string, unknown>): LabelDesign | undefined {
  const { width, height, orientation, fieldGap = 1, layoutMode = "flow" } = input;
  if (!((width === 60 && height === 40) || (width === 80 && height === 50))) return;
  if (orientation !== "portrait" && orientation !== "landscape") return;
  if (!within(fieldGap, 0, 8) || (layoutMode !== "flow" && layoutMode !== "free")) return;
  const fields = readFields(input.fields);
  const elements = readElements(input.elements ?? []);
  if (!fields || !elements) return;
  if (!fields.some(field => field.visible) && !(layoutMode === "free" && elements.some(element => element.type === "barcode"))) return;
  return {
    id: typeof input.id === "string" ? input.id : "", templateName: typeof input.templateName === "string" ? input.templateName.trim() : "",
    width, height, orientation, fieldGap, layoutMode, fields, elements,
    isDefault: input.isDefault === true, updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : "",
  };
}

function readDesign(row: TemplateRow) {
  let raw: unknown;
  try { raw = JSON.parse(row.fields); } catch { return; }
  const settings = isRecord(raw) ? raw : {};
  return designFrom({ ...settings, ...row, templateName: row.name, fields: Array.isArray(raw) ? raw : settings.fields });
}

// Keep the stored orientation, hidden shapes and element IDs while editing.
// Only the renderer rotates the physical paper and extracts the active shapes.
export function printTemplate(design: LabelDesign): LabelTemplate {
  const { width, height, orientation, fields } = design;
  // An unfinished number input can be NaN while the designer is still open.
  const fieldGap = within(design.fieldGap, 0, 8) ? design.fieldGap : 1;
  const portrait = orientation === "portrait";
  const free = design.layoutMode === "free";
  const elements: LabelTemplate["elements"] = [];
  for (const shape of free ? design.elements : []) {
    const { type, x, y, width, height, style } = shape;
    if (type === "line") {
      elements.push({ type, x, y, width, height, color: style.stroke ?? "#111111", pattern: style.lineStyle ?? "solid", thickness: style.strokeWidth ?? 1 });
    } else {
      elements.push({ type, x, y, width, height, key: shape.contentKey, foreground: style.foreground ?? "#111111",
        background: style.background ?? "#ffffff", showText: style.showText !== false, fontSize: style.fontSize ?? 7 });
    }
  }
  return {
    id: design.id, name: design.templateName, width: portrait ? height : width, height: portrait ? width : height,
    fieldGap, fields, elements, free,
  };
}

export function availableDesigns(rows: TemplateRow[]) {
  if (!rows.length) return [builtIn];
  return rows.map(readDesign).filter(design => design !== undefined).map((design, index) => ({ ...design, isDefault: index === 0 }));
}

export function resolveTemplates(rows: TemplateRow[], requestedId?: string) {
  // Rows are ordered by default flag and then original creation time.
  const available = availableDesigns(rows);
  const options = available.map(({ id, templateName: name, isDefault }) => ({ id, name, isDefault }));
  const design = requestedId ? available.find(row => row.id === requestedId) : available[0];
  const selected = design ? printTemplate(design) : undefined;
  return { options, selected };
}
