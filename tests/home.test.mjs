import assert from "node:assert/strict";
import test from "node:test";
import { entries, entryHref, resolveEntry, groups, shortcuts, alerts } from "../src/components/original-home/home-entries.ts";
import { findDevices, inventoryTotal, warehouseOptions } from "../src/components/original-home/inventory-totals.ts";

test("the approved warehouse totals and scoped search agree with the selected demo warehouse", () => {
  assert.equal(inventoryTotal(""), 1286);
  assert.deepEqual(warehouseOptions.map(inventoryTotal), [550, 400, 336]);
  assert.equal(findDevices(" mb14cn0826 ", warehouseOptions[0])[0].code, "SC-1028");
  assert.equal(findDevices("MB14CN0826", warehouseOptions[1]).length, 0);
  assert.equal(findDevices("ThinkPad")[0].warehouse, warehouseOptions[1]);
  assert.equal(findDevices("sc-1236")[0].warehouse, warehouseOptions[2]);
  assert.deepEqual(findDevices("no match"), []);
});

test("every handoff action is reachable once in the app directory, including on mobile", () => {
  const keys = groups.flatMap(group => group.items);
  assert.deepEqual(keys.sort(), Object.keys(entries).sort());
  for (const key of shortcuts) assert.ok(key === "apps" || keys.includes(key));
  for (const { target } of alerts) assert.ok(keys.includes(target));
  assert.equal(entries.purchase.path, "/orders");
  assert.equal(entries.history.path, "/inventory?status=all");
  assert.equal(entries.transfer.path, "/inventory?view=transfers");
  assert.equal(entries.serviceStock.path, "/after-sales?view=stock");
});

test("shared business paths restore each entry independently from its URL", () => {
  for (const key of Object.keys(entries)) {
    const url = new URL(entryHref(key), "http://localhost");
    assert.equal(resolveEntry(url.pathname, url.searchParams), key);
  }
  assert.equal(resolveEntry("/missing", new URLSearchParams()), undefined);
  assert.equal(resolveEntry("/inventory", new URLSearchParams("inventoryId=SC-1028")), "devices");
  assert.equal(resolveEntry("/inventory", new URLSearchParams("status=current_stock&inventoryId=SC-1028")), "inventory");
  assert.equal(entryHref("pending", { orderNumber: "CG-1221-08" }), "/orders?status=pending&orderNumber=CG-1221-08");
  const scoped = new URL(entryHref("inventory", { warehouseId: warehouseOptions[0], search: "A&B", productType: "" }), "http://localhost");
  assert.equal(scoped.searchParams.get("warehouseId"), warehouseOptions[0]);
  assert.equal(scoped.searchParams.get("search"), "A&B");
  assert.equal(scoped.searchParams.has("productType"), false);
});
