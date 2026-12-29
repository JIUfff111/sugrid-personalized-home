type Cell = string | number | null | undefined;

// Quote text (including embedded commas and line breaks) and keep spreadsheet
// applications from evaluating user-entered text as formulas.
function cell(value: Cell) {
  if (typeof value === "number") return String(value);
  const text = value ?? "";
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csvText(header: string[], rows: Iterable<Cell[]>) {
  const lines = [header.map(cell).join(",")];
  for (const row of rows) lines.push(row.map(cell).join(","));
  return "\ufeff" + lines.join("\r\n");
}

export function csvResponse(csv: string, filename: string) {
  return new Response(csv, { headers: {
    "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${filename}.csv"`,
  } });
}
