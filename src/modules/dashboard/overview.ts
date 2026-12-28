import { assertInventoryView, assertWarehouseAccess, AuthError, type AuthUser } from "@/lib/auth";
import db from "@/lib/db";
import { resolveDashboardPeriod } from "./period";
import { activeWarehouses, pendingWork, salesSnapshots, stockByWarehouse } from "./queries";
import { summarizeSales } from "./sales";

export type DashboardData = ReturnType<typeof dashboard>;
export type WarehouseOption = ReturnType<typeof warehouseOptions>[number];

export function warehouseOptions(user: AuthUser, params: URLSearchParams) {
  const transferTargets = params.get("resource") === "transfer-targets";
  if (transferTargets && user.role === "viewer") throw new AuthError("FORBIDDEN", "普通用户无权查看调拨目标");
  if (user.role !== "admin") assertInventoryView(user);
  const assignedTo = user.role === "warehouse_manager" && !transferTargets ? user.id : undefined;
  return activeWarehouses(db, assignedTo);
}

function stockSnapshot(canViewInventory: boolean, warehouseId: string | null) {
  if (!canViewInventory) return { inStock: 0, inStockCost: 0, warehouseStock: [], allWarehouseStock: 0 };
  const totals = stockByWarehouse(db);
  const counts = new Map(totals.map(row => [row.warehouseId, row.count]));
  const warehouseStock = activeWarehouses(db).map(({ id }) => ({ warehouseId: id, count: counts.get(id) ?? 0 }));
  // Historical stock still belongs to the all-warehouse total even when a warehouse is now disabled.
  const allWarehouseStock = totals.reduce((total, row) => total + row.count, 0);
  const selected = warehouseId ? totals.filter(row => row.warehouseId === warehouseId) : totals;
  const inStock = warehouseId ? counts.get(warehouseId) ?? 0 : allWarehouseStock;
  const inStockCost = selected.reduce((total, row) => total + row.costCents, 0) / 100;
  return { inStock, inStockCost, warehouseStock, allWarehouseStock };
}

export function dashboard(user: AuthUser, params: URLSearchParams, now = new Date()) {
  if (user.role !== "admin") throw new AuthError("FORBIDDEN", "仅管理员可查看经营数据");
  const canViewInventory = user.isSystemAccount || user.canViewInventory;
  const period = resolveDashboardPeriod(params, now);
  const warehouseId = params.get("warehouseId");
  return db.transaction(() => {
    if (warehouseId) assertWarehouseAccess(user, warehouseId);
    const { inStock, inStockCost, warehouseStock, allWarehouseStock } = stockSnapshot(canViewInventory, warehouseId);
    const { pendingOrders, pendingOrderCount, pendingReturnCount } = pendingWork(db, canViewInventory);
    const { byDate, salesQuantity, salesAmount, salesProfit } = summarizeSales(salesSnapshots(db, period));
    return {
      canViewInventory, period, updatedAt: now.toISOString(), pendingOrders, byDate, warehouseStock, allWarehouseStock,
      stats: { inStock, inStockCost, pendingOrderCount, pendingReturnCount, salesQuantity, salesAmount, salesProfit },
    };
  })();
}
