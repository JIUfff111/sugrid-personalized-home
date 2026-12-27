import { useMemo, useSyncExternalStore } from "react";
import type { Device } from "../original-home/inventory-totals";
import { currentCases, useServiceRecords } from "./use-service-preview";
import { currentInventory, restocked, updateInventory, useInventoryPreview } from "./use-inventory-preview";
import { useRentalOrders } from "./use-rental-preview";
import { canCancelSale, saleMachine, saleOrders, type SaleHeader, type SaleLine, type SaleOrder } from "./sale-data";

// The client router keeps this module alive between workspaces. Refreshing returns to the sample ledger.
const empty: readonly SaleOrder[] = [];
const listeners = new Set<() => void>();
let preview = empty;
let orders: readonly SaleOrder[] = saleOrders;
const priorStock = new Map<string, Device[]>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: readonly SaleOrder[], count: number) {
  orders = next;
  preview = orders.slice(0, count);
  listeners.forEach(listener => listener());
}

export function useSalePreview() {
  return useSyncExternalStore(subscribe, () => preview, () => empty);
}

export function useSaleOrders() {
  const sales = useSyncExternalStore(subscribe, () => orders, () => saleOrders);
  const cases = useServiceRecords();
  const rentals = useRentalOrders();
  const inventory = useInventoryPreview();
  return useMemo(() => {
    const buyouts: SaleOrder[] = [];
    for (const order of rentals) {
      for (const machine of order.machines) {
        if (!machine.preview || !machine.buyout || !machine.actualEnd) continue;
        const item = inventory.find(row => row.code === machine.code && row.sn === machine.sn);
        if (!item) continue;
        buyouts.push({ number: `XS-${order.number}-${machine.code}`, orderNo: machine.buyout.number,
          rental: order.number, channel: "租赁买断", date: machine.actualEnd, status: "有效销售", tracking: "原机买断",
          warehouse: machine.warehouse, items: [saleMachine({ item, price: String(machine.buyout.price), note: "" })] });
      }
    }
    const linked = sales.map(order => {
      if (order.rental && !rentals.some(row => row.number === order.rental && row.machines.some(item => item.buyout?.number === order.number))) {
        return { ...order, status: "已撤销" };
      }
      const items = order.items.map(item => {
        const record = cases.find(record => record.sale === order.number && record.sn === item.sn);
        return record ? { ...item, service: record.number } : item;
      });
      for (const record of cases) {
        if (record.sale !== order.number || !record.replacement?.includes("已发货")) continue;
        const sn = record.replacement.split(" · ")[0];
        const item = inventory.find(row => row.sn === sn);
        if (item && !items.some(line => line.sn === sn)) {
          items.push({ ...saleMachine({ item, price: "0", note: record.replacement }), service: record.number, exchange: true });
        }
      }
      return { ...order, items };
    });
    return [...buyouts, ...linked];
  }, [sales, cases, inventory, rentals]);
}

export function confirmSale(header: SaleHeader, lines: SaleLine[]) {
  const codes = new Set(lines.map(line => line.item.code));
  const available = new Set(currentInventory().filter(item => item.business.includes("sales")));
  if (!codes.size || codes.size !== lines.length || lines.some(line => !available.has(line.item))) return;

  const prefix = `XS-${header.date.slice(5).replace("-", "")}-`;
  const sequence = Math.max(0, ...orders.filter(order => order.number.startsWith(prefix)).map(order => Number(order.number.slice(prefix.length)))) + 1;
  const items = lines.map(saleMachine);
  const order: SaleOrder = {
    number: `${prefix}${String(sequence).padStart(2, "0")}`,
    orderNo: header.number.trim(),
    channel: header.channel,
    date: header.date,
    warehouse: Array.from(new Set(items.map(item => item.warehouse))).join("、"),
    tracking: header.tracking.trim() || "未填写",
    remark: header.remark.trim(),
    status: "有效销售",
    items,
  };
  const configured = lines.map(({ item, change }, index) => change ? { ...item, ...change, spec: items[index].spec } : item);
  priorStock.set(order.number, configured);
  updateInventory(configured.map(item => ({ ...item, source: "销售出库", from: `销售单 ${order.number}`, date: order.date,
    destination: "已售", days: null, business: [], customStatusId: "" })));
  publish([order, ...orders], preview.length + 1);
  return order;
}

export function cancelSale(number: string, reason: string) {
  const sale = orders.find(order => order.number === number);
  if (!sale || !canCancelSale(sale) || !reason.trim() || currentCases().some(record => record.sale === number)) return false;
  const sold = currentInventory().filter(item => item.destination === "已售" && item.from === `销售单 ${number}`);
  if (sold.length !== sale.items.length) return false;
  updateInventory(priorStock.get(number) ?? sold.map(item => restocked(item, "撤销销售", item.from)));
  priorStock.delete(number);
  const cancelled = { ...sale, status: "已撤销", cancelReason: reason.trim() };
  publish(orders.map(order => order === sale ? cancelled : order), preview.length);
  return true;
}
