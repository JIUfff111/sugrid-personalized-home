import { applyCell, cellAt, dropFormulaResults, rowsOf, type Cell, type Change, type Location, type Snapshot,
  type Value } from "@/modules/workbooks/model";

export function equalPoint(a: Location | undefined, b: Location) {
  return a?.sheetId === b.sheetId && a.row === b.row && a.col === b.col;
}

export function displayCell(cell: Cell) {
  if (cell?.v != null) return cell.t === 3 ? cell.v ? "TRUE" : "FALSE" : String(cell.v);
  return cell?.f || cell?.p?.body?.dataStream?.trimEnd() || "";
}

export function enteredValue(draft: string, previous: Cell): Value {
  if (draft === "") return null;
  if (draft.startsWith("'")) return draft.slice(1);
  if (previous?.t === 4 || typeof previous?.v === "string") return draft;
  if (/^(true|false)$/i.test(draft)) return draft.toLowerCase() === "true";
  // Preserve serials, phone numbers, leading zeroes and long identifiers exactly.
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(draft) && draft.replace(/\D/g, "").length <= 15) return Number(draft);
  return draft;
}

export function changedSnapshot(previous: Snapshot, changes: Change[]) {
  if (!changes.length) return previous;
  const snapshot = structuredClone(previous);
  changes.forEach(point => applyCell(snapshot, point, point.cell));
  dropFormulaResults(snapshot);
  return snapshot;
}

export function searchCells(snapshot: Snapshot, term: string) {
  const query = term.trim().toLocaleLowerCase();
  const results: Location[] = [];
  if (!query) return results;
  for (const sheetId of snapshot.sheetOrder) {
    const sheet = snapshot.sheets[sheetId];
    if (sheet.hidden) continue;
    for (const [r, row] of Object.entries(rowsOf(sheet))) {
      for (const [c, cell] of Object.entries(row)) {
        if (displayCell(cell).toLocaleLowerCase().includes(query)) results.push({ sheetId, row: +r, col: +c });
      }
    }
  }
  return results;
}

export function displayValue(snapshot: Snapshot, point: Location, editing: boolean) {
  const cell = cellAt(snapshot, point);
  if (editing) return cell?.f || displayCell(cell);
  const style = typeof cell?.s === "string" ? snapshot.styles?.[cell.s] : cell?.s;
  const pattern = style?.n?.pattern;
  if (pattern && typeof cell?.v === "number") {
    if (/[yd]/i.test(pattern.replace(/"[^"]*"/g, ""))) {
      const epoch = snapshot.dateSystem === "date1904" ? 24107 : 25569;
      const instant = new Date(Math.round((cell.v - epoch) * 86_400_000));
      if (Number.isFinite(+instant)) return instant.toISOString().slice(0, /h/i.test(pattern) ? 19 : 10).replace("T", " ");
    }
    if (pattern.includes("%")) return String(Number((cell.v * 100).toFixed(6))) + "%";
    if (/^0+$/.test(pattern)) return String(cell.v).padStart(Math.min(pattern.length, 64), "0");
  }
  return displayCell(cell);
}
