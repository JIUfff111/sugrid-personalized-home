import assert from "node:assert/strict";
import test from "node:test";
import { allowedAddress, landingPage, loginDestination, workspaceKey } from "../src/components/original-home/home-entries.ts";
import { salesTrend } from "../src/components/original-home/sales-trend.ts";

const admin = {
  id: "a", role: "admin", canViewInventory: true, canEditInventory: true, isSystemAccount: false,
  warehouses: [{ id: "w1", status: "active" }, { id: "w2", status: "active" }],
  workbookPermissions: { daily: { access: "read" }, "after-sales": { access: "none" } },
};
const manager = { ...admin, role: "warehouse_manager" };
const viewer = { ...admin, role: "viewer", canEditInventory: false };

test("login returns to known authorized addresses only", () => {
  const open = (user, returnTo) => loginDestination(user, new URLSearchParams({ returnTo }));
  for (const unsafe of ["//other.invalid", "/\\other.invalid", "https://other.invalid", "/inventory/../orders", "/api/dashboard", "/settings/data"]) {
    assert.equal(open(admin, unsafe), "/");
  }
  assert.equal(open(admin, "/orders?status=pending&recordId=xyz"), "/orders?status=pending&recordId=xyz");
  assert.equal(open(manager, "/inventory?warehouseId=w2"), "/inventory?warehouseId=w2");
  assert.equal(open(manager, "/inventory?warehouseId=unknown"), "/inventory");
  assert.equal(landingPage({ ...manager, canViewInventory: false }), "/settings/account");
  assert.equal(allowedAddress(manager, "/data?category=after-sales"), false);
  assert.equal(allowedAddress(manager, "/data?category=daily"), true);
  assert.equal(allowedAddress(manager, "/settings/print/preview?ids=aa"), true);
  for (const href of ["/", "/orders", "/inventory?view=transfers", "/inventory/analysis", "/inventory?tab=history", "/settings/print/preview"]) {
    assert.equal(allowedAddress(viewer, href), false);
  }
  assert.equal(allowedAddress(viewer, "/inventory?status=all&inventoryId=1"), true);
});

test("page identity is stable across warehouse ordering and isolated on access changes", () => {
  const key = workspaceKey(admin, true);
  assert.equal(key, workspaceKey({ ...admin, warehouses: admin.warehouses.toReversed() }, true));
  assert.notEqual(key, workspaceKey(admin, false));
  for (const change of [{ id: "b" }, { role: "viewer" }, { canEditInventory: false }, { isSystemAccount: true }, { warehouses: [] }]) {
    assert.notEqual(key, workspaceKey({ ...admin, ...change }, true));
  }
});

test("dashboard fills omitted dates over month boundaries and supports a single day without sales", () => {
  const days = salesTrend({ period: { dateFrom: "2026-11-30", dateTo: "2026-12-02" }, byDate: [{ name: "2026-12-01", amount: 12800.8 }] });
  assert.deepEqual(days.labels, ["11/30", "12/01", "12/02"]);
  assert.deepEqual(days.series, [0, 12800.8, 0]);
  assert.ok(days.step * 4 >= 12800.8);
  const first = salesTrend({ period: { dateFrom: "2026-12-01", dateTo: "2026-12-01" }, byDate: [] });
  assert.deepEqual(first.ticks, [0]);
  assert.deepEqual(first.series, [0]);
  assert.ok(first.step > 0);
});
