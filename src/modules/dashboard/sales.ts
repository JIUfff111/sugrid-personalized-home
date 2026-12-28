import type { SaleLine, salesSnapshots } from "./queries";

type Snapshot = Record<string, unknown>;
type SalesDay = { name: string; quantity: number; amount: number; profit: number };

function parseSnapshot(value: string | null): unknown {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

function isLine(value: unknown): value is Snapshot {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numeric(value: unknown) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function isExchange(line: Snapshot) {
  return line.itemType === "exchange" || Boolean(line.afterSaleId);
}

// A delivery may be stored in both the old order JSON and normalized rows. One
// machine can be resold under a later order, so the map is deliberately per sale.
function effectiveLines(items: string, normalized: SaleLine[]) {
  const sales = new Map<string, Snapshot>();
  const replacements = new Set<string>();
  const legacy = parseSnapshot(items);
  if (Array.isArray(legacy)) {
    for (const line of legacy) {
      if (!isLine(line)) continue;
      const id = String(line.inventoryId || line.id || "");
      if (isExchange(line)) replacements.add(id);
      else if (!sales.has(id)) sales.set(id, line);
    }
  }
  for (const line of normalized) {
    const id = line.inventoryId;
    const snapshot = parseSnapshot(line.snapshot);
    if (isExchange(line) || (isLine(snapshot) && snapshot.afterSaleId)) continue;
    // Early migrations marked all lines as sales. Preserve an unambiguous exchange.
    if (replacements.has(id) && !sales.has(id)) continue;
    sales.set(id, line);
  }
  return sales.values();
}

export function summarizeSales({ sales, lines }: ReturnType<typeof salesSnapshots>) {
  const grouped = new Map<string, SaleLine[]>();
  for (const line of lines) {
    const order = grouped.get(line.salesRecordId);
    if (order) order.push(line);
    else grouped.set(line.salesRecordId, [line]);
  }
  const days = new Map<string, SalesDay>();
  let salesQuantity = 0;
  let salesAmount = 0;
  let salesProfit = 0;
  for (const sale of sales) {
    const day = days.get(sale.saleDate) ?? { name: sale.saleDate, quantity: 0, amount: 0, profit: 0 };
    for (const line of effectiveLines(sale.items, grouped.get(sale.id) ?? [])) {
      const amount = numeric(line.sellingPrice);
      const profit = line.profit == null ? amount - numeric(line.purchasePrice) : numeric(line.profit);
      day.quantity++;
      day.amount += amount;
      day.profit += profit;
      salesQuantity++;
      salesAmount += amount;
      salesProfit += profit;
    }
    if (day.quantity) days.set(day.name, day);
  }
  return { byDate: Array.from(days.values()), salesQuantity, salesAmount, salesProfit };
}
