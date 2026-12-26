import assert from "node:assert/strict";
import test from "node:test";
import { entries, groups, shortcuts, alerts } from "../src/components/original-home/home-entries.ts";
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
