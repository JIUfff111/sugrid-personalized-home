import type { ICellData, IWorkbookData } from "@univerjs/core";
import type { WorkbookCategory, WorkbookPermission } from "@/lib/workbook-access";

export const limits = { sheets: 50, rows: 50_000, columns: 512, used: 150_000, merges: 1000,
  file: 15 * 1024 * 1024, snapshot: 12 * 1024 * 1024, text: 32_767 };
export const categories = { daily: "每日工单", "after-sales": "售后工单" };
export type Snapshot = IWorkbookData;
export function rowsOf(sheet: Snapshot["sheets"][string]): Record<number, Record<number, ICellData>> {
  return sheet.cellData ?? {};
}
export type Cell = ICellData | null;
export type Value = string | number | boolean | null;
export type Location = { sheetId: string; row: number; col: number };
export type Lock = { editorName: string; expiresAt: string; owner: "same-session" | "same-account" | "other" };
export type CellLock = Location & { editorName: string; expiresAt: string; mine: boolean };
export type Claim = { lockToken: string; expiresAt: string; baseVersion: number; cell: Cell };
export type Change = Location & { version: number; cell: Cell };
export type Lease = { token: string; expiresAt: string; version: number; editorName: string };
export type Book = {
  id: string; category: WorkbookCategory; name: string; version: number;
  createdAt: string; updatedAt: string; createdByName: string; updatedByName: string;
  deletedAt: string | null; originalFileName: string | null; lock: Lock | null;
};
export type BookDetail = Book & { snapshot: Snapshot; permissions: WorkbookPermission };
export type Revision = {
  version: number; createdAt: string; createdByName: string;
  reason: "create" | "save" | "import" | "restore"; restoredFromVersion: number | null;
};
export type Collaboration = {
  version: number; structuralVersion: number; name: string; permissions: WorkbookPermission;
  requiresReload: boolean; changes: Change[]; locks: CellLock[]; exclusiveLock: Lock | null;
};

export function columnName(col: number) {
  let label = "";
  for (let index = col + 1; index > 0; index = Math.floor((index - 1) / 26)) {
    label = String.fromCharCode(65 + (index - 1) % 26) + label;
  }
  return label;
}

export function address({ row, col }: Pick<Location, "row" | "col">) {
  return columnName(col) + (row + 1);
}

export function parseAddress(label: string) {
  const match = /^\$?([a-z]{1,3})\$?([1-9]\d{0,6})$/i.exec(label);
  if (!match) return;
  let column = 0;
  for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
  return { row: Number(match[2]) - 1, col: column - 1 };
}

export function cellAt(snapshot: Snapshot, { sheetId, row, col }: Location): Cell {
  return snapshot.sheets[sheetId]?.cellData?.[row]?.[col] ?? null;
}

export function applyCell(snapshot: Snapshot, { sheetId, row, col }: Location, cell: Cell) {
  const rows = snapshot.sheets[sheetId].cellData ??= {};
  if (cell) (rows[row] ??= {})[col] = cell;
  else if (rows[row]) {
    delete rows[row][col];
    if (!Object.keys(rows[row]).length) delete rows[row];
  }
}

// An incremental cell edit invalidates dependent formula results across sheets.
export function dropFormulaResults(snapshot: Snapshot) {
  for (const sheet of Object.values(snapshot.sheets)) {
    for (const row of Object.values(rowsOf(sheet))) {
      for (const cell of Object.values(row)) {
        if (cell?.f || cell?.si) {
          delete cell.v;
          delete cell.t;
        }
      }
    }
  }
}
