// Hidden work pages suspend their subscriptions. Keep a revision for each
// affected endpoint so resuming a page also invalidates its previous response.
const sales = ["/api/sales", "/api/sales-channels", "/api/sales/records"];
const inventory = [
  ...sales, "/api/returns", "/api/after-sales", "/api/rentals", "/api/dashboard", "/api/alerts", "/api/inventory", "/api/inventory/edit",
  "/api/inventory/analysis", "/api/inventory/movements",
  "/api/inventory/status-definitions", "/api/purchase-orders", "/api/transfers",
];
const revisions = new Map<string, number>();
const listeners = new Set<() => void>();

export function subscribeToChanges(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function workspaceRevision(path: string | null) {
  return path ? revisions.get(path.split("?", 1)[0]) ?? 0 : 0;
}

function invalidate(endpoints: string[]) {
  for (const endpoint of endpoints) revisions.set(endpoint, workspaceRevision(endpoint) + 1);
  listeners.forEach(notify => notify());
}

export function inventoryChanged() {
  invalidate(inventory);
}

export function channelsChanged() {
  invalidate(sales);
}

export function workbooksChanged() {
  invalidate(["/api/workbooks"]);
}

export function accountsChanged() {
  invalidate(["/api/workbooks", "/api/users", "/api/alerts", "/api/purchase-catalog", "/api/rentals", "/api/account/sessions"]);
}

export function warehousesChanged() {
  invalidate([...inventory, "/api/warehouses", "/api/warehouses/management", "/api/purchase-catalog", "/api/users"]);
}

export function managedDataChanged() {
  invalidate([...inventory, "/api/warehouses", "/api/warehouses/management", "/api/purchase-catalog", "/api/users",
    "/api/account/sessions", "/api/suppliers", "/api/manual-skus", "/api/label-templates", "/api/workbooks"]);
}
