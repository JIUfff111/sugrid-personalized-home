import type { Device } from "../original-home/inventory-totals";
import { beijingDate } from "./business-time";
import { currentInventory, restocked, updateInventory } from "./use-inventory-preview";
import { previewStore } from "./preview-store";
import { rentals, type RentalOrder } from "./service-rental-samples";

const ledger = previewStore<readonly RentalOrder[]>(rentals);
export const useRentalOrders = ledger.useSnapshot;

export function updateRentalPreview(previous: RentalOrder, next: RentalOrder) {
  const orders = ledger.read();
  if (!orders.includes(previous)) return;
  const changes: Device[] = [];
  const from = `租赁单 ${next.number}`;
  const date = beijingDate();
  for (const machine of next.machines) {
    if (!machine.preview || previous.machines.includes(machine)) continue;
    const item = currentInventory().find(row => row.sn === machine.sn && row.from === from);
    if (!item) continue;
    if (machine.status === "已归还") {
      changes.push(restocked(item, "租赁归还", from, machine.warehouse, machine.actualEnd));
    } else if (machine.status === "已买断") {
      changes.push({ ...item, destination: "已售", source: "租赁买断", date: machine.actualEnd || date, overdue: false, dueDate: "" });
    } else {
      changes.push({ ...item, destination: "出租中", source: item.source === "租赁买断" ? "撤销买断" : "续租",
        dueDate: machine.end, overdue: machine.end < date, date });
    }
  }
  updateInventory(changes);
  ledger.publish(orders.map(item => item === previous ? { ...next, preview: true } : item));
}
