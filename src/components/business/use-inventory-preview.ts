import { archives, type Device } from "../original-home/inventory-totals";
import { previewStore } from "./preview-store";
import { beijingDate, beijingTime } from "./business-time";

const stock = previewStore<Device[]>(archives);
export const useInventoryPreview = stock.useSnapshot;
export const currentInventory = stock.read;

type Movement = { time: string; action: string; location: string; reference: string; actor: string };
const history = new Map<string, Movement[]>();
export function previewMovements(code: string) {
  return history.get(code) ?? [];
}

function recordMovement(previous: Device, next: Device, time: string) {
  const reserved = next.reservation && previous.reservation !== next.reservation;
  const released = previous.reservation && !next.reservation && previous.destination === next.destination;
  const action = reserved ? (next.reservation.startsWith("DB-") ? "调拨占用" : "换货预留")
    : released ? "解除占用" : previous.destination === "已售" && next.destination === "在库" && next.source !== "售后入库" ? "撤销销售" : next.source;
  const reference = reserved ? next.reservation : released ? previous.reservation : action === "撤销销售" ? previous.from : next.from;
  const location = previous.warehouse !== next.warehouse ? `${previous.warehouse} → ${next.warehouse}` : `${next.warehouse} · ${next.destination}`;
  const event = { time, action, location, reference, actor: "陈晓" };
  history.set(next.code, [event, ...previewMovements(next.code)]);
}

// Apply each interaction to the current snapshot, in the order it happened. A later sale
// must supersede a rental return even if the operator then revisits the rental ledger.
export function updateInventory(items: Device[]) {
  if (!items.length) return;
  const changes = new Map(items.map(item => [item.code, item]));
  const time = beijingTime();
  const rows = stock.read().map(row => {
    const updated = changes.get(row.code);
    changes.delete(row.code);
    if (updated && updated !== row) recordMovement(row, updated, time);
    return updated ?? row;
  });
  for (const item of changes.values()) {
    history.set(item.code, [{ time, action: "采购入库", location: `${item.inbound.supplier} → ${item.warehouse}`,
      reference: item.inbound.purchaseNo, actor: "陈晓" }]);
  }
  stock.publish([...changes.values(), ...rows]);
}

export function restocked(item: Device, source: string, from: string, warehouse = item.warehouse, date = beijingDate()): Device {
  return { ...item, warehouse, date, source, from, destination: "在库", customStatusId: "", reservation: "",
    dueDate: "", overdue: false, days: Math.max(0, (Date.parse(beijingDate()) - Date.parse(date)) / 86400000),
    business: ["sales", "rentals", "transfers", "supplierReturns"] };
}
