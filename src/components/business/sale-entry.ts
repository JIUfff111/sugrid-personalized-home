import type { SaleDesk, SaleDevice, SaleInput, SaleWarehouse } from "@/modules/sales/types";

export type SaleLine = { item: SaleDevice; price: string; note: string; change?: { ram: string; storage: string } };
export type SaleHeader = { channelId: string; date: string; number: string; tracking: string; remark: string };

const currency = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (value: number) => `¥${currency.format(value)}`;
export const validPrice = (value: string) => /^\d+(?:\.\d{1,2})?$/.test(value.trim()) && Number(value) <= Number.MAX_SAFE_INTEGER / 100;

export function warehouseChoices(sites: SaleWarehouse[]) {
  const counts = new Map<string, number>();
  for (const site of sites) counts.set(site.name, (counts.get(site.name) ?? 0) + 1);
  return sites.map(site => {
    const suffix = counts.get(site.name) === 1 ? "" : ` · ${site.code || site.id}`;
    return { id: site.id, label: `${site.name}${suffix}${site.status === "active" ? "" : "（已停用）"}` };
  });
}

export function saleSelection(data: Pick<SaleDesk, "items" | "duplicates" | "rejected">, selected: string[]) {
  const seen = new Set(selected);
  const items = data.items.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return { items, rejected: data.rejected, duplicates: data.duplicates + data.items.length - items.length };
}

export function addDevices(lines: SaleLine[], items: SaleDevice[]): SaleLine[] {
  const added = saleSelection({ items, duplicates: 0, rejected: [] }, lines.map(line => line.item.id));
  return [...lines, ...added.items.map(item => ({ item, price: "", note: "" }))];
}

function lineCents(line: SaleLine) {
  const cost = Math.round(line.item.purchasePrice * 100);
  const amount = validPrice(line.price) ? Math.round(Number(line.price) * 100) : 0;
  return { cost, amount };
}

export function lineProfit(line: SaleLine) {
  const { cost, amount } = lineCents(line);
  return (amount - cost) / 100;
}

export function saleTotals(lines: SaleLine[]) {
  let cost = 0;
  let amount = 0;
  for (const line of lines) {
    const cents = lineCents(line);
    cost += cents.cost;
    amount += cents.amount;
  }
  return { amount: amount / 100, cost: cost / 100, profit: (amount - cost) / 100 };
}

export function saleRequest(header: SaleHeader, lines: SaleLine[], expectedChannelName: string): Omit<SaleInput, "operationId"> {
  return {
    saleChannelId: header.channelId, expectedChannelName, saleOrderNo: header.number.trim(), saleDate: header.date,
    trackingNo: header.tracking.trim(), remark: header.remark.trim(),
    items: lines.map(({ item, price, note, change }) => ({
      inventoryId: item.id, sellingPrice: Number(price), remark: note.trim(), expectedSn: item.sn,
      expectedRam: item.ram, expectedStorage: item.storage, expectedPurchasePrice: item.purchasePrice,
      expectedWarehouseId: item.warehouseId,
      assetChange: change && {
        ram: change.ram === item.ram ? undefined : change.ram,
        storage: change.storage === item.storage ? undefined : change.storage,
      },
    })),
  };
}

export function saleLookup(field: "sn" | "inventoryId", values: string[], lookup = true, endpoint = "/api/sales") {
  const query = new URLSearchParams();
  if (lookup) query.set("lookup", "1");
  if (!values.length) query.set("limit", "4");
  for (const value of values) query.append(field, value);
  return `${endpoint}${endpoint.includes("?") ? "&" : "?"}${query}`;
}
