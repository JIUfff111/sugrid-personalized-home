import type { Device } from "../original-home/inventory-totals";
import { beijingDate } from "./business-time";
import { previewStore } from "./preview-store";
import { currentInventory, restocked, updateInventory } from "./use-inventory-preview";
import { serviceRecords, type ServiceRecord } from "./service-samples";

const ledger = previewStore(serviceRecords);
export const useServiceRecords = ledger.useSnapshot;
export const currentCases = ledger.read;
const reservations = new Map<string, Device>();

export function updateCase(record: ServiceRecord) {
  const rows = currentInventory();
  const changes: Device[] = [];
  const from = `售后单 ${record.number}`;
  const date = beijingDate();
  const original = rows.find(item => item.code === record.code && item.sn === record.sn);
  if (original) {
    if (record.stage === "已转正式库存" || record.stage === "已退款并恢复库存") {
      changes.push(restocked(original, "售后入库", from, record.location));
    } else if (record.stage === "已归还客户" || record.stage === "已取消") {
      changes.push({ ...original, destination: "已售", source: record.stage, from, date });
    } else {
      const source = record.stored ? "售后签收" : "售后登记";
      if (original.destination !== "售后暂存" || original.source !== source || original.from !== from) {
        changes.push({ ...original, destination: "售后暂存", source, from, date });
      }
    }
  }
  const held = rows.find(item => item.reservation === record.number);
  const replacement = record.replacement?.split(" · ")[0];
  if (held && held.sn !== replacement) {
    changes.push(reservations.get(record.number) ?? { ...held, reservation: "", business: ["sales", "rentals", "transfers", "supplierReturns"] });
    reservations.delete(record.number);
  }
  const target = rows.find(item => item.sn === replacement);
  if (target && record.replacement?.includes("已预留") && target !== held) {
    reservations.set(record.number, target);
    changes.push({ ...target, reservation: record.number, business: [] });
  } else if (held && held.sn === replacement && record.replacement?.includes("已发货")) {
    changes.push({ ...held, source: "换货发出", from, date, destination: "已售", days: null, reservation: "", customStatusId: "" });
    reservations.delete(record.number);
  }
  updateInventory(changes);
  ledger.publish([record, ...ledger.read().filter(item => item.number !== record.number)]);
}
