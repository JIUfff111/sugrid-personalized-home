import assert from "node:assert/strict";
import { test } from "node:test";
import {
  batchRequest, changeSelection, inventoryCapability, inventoryRequest, inventoryScope, lookupBatch, mergeSerials, reportParams,
} from "../src/components/business/inventory-view.ts";
import { columnLayout, defaultSettings, restoreColumns, visibleColumns } from "../src/modules/inventory/columns.ts";

test("analysis and export preserve list constraints without paging or active dialog state", () => {
  const params = new URLSearchParams("warehouseId=a&status=all&sn=A&sn=B&customStatusId=one&customStatusId=two&order=cost-asc&page=4&pageSize=50&inventoryId=z&reportPage=2&group=old");
  const query = reportParams(inventoryScope(params), params);
  assert.deepEqual(query.getAll("sn"), ["A","B"]);
  assert.deepEqual(query.getAll("customStatusId"), ["one","two"]);
  for (const key of ["warehouseId","status","order"]) assert.equal(query.get(key), params.get(key));
  for (const key of ["page","pageSize","inventoryId","reportPage","group"]) assert.equal(query.has(key), false);
});

const requestParams = path => new URL(path, "http://localhost").searchParams;

test("inventory list translates machine search, scopes and paging without narrowing to the open detail", () => {
  const params = new URLSearchParams("warehouseId=w-1&status=all&search=abc&configSearch=2024+苹果&customStatusId=hold&customStatusId=lease&inventoryId=internal-2&page=2&pageSize=50&order=cost-desc");
  const query = requestParams(inventoryRequest(inventoryScope(params), params));
  assert.equal(query.get("searchMode"), "machine");
  assert.equal(query.get("search"), "abc");
  assert.equal(query.get("configSearch"), "2024 苹果");
  assert.deepEqual(query.getAll("customStatusId"), ["hold", "lease"]);
  assert.equal(query.get("warehouseId"), "w-1");
  assert.equal(query.get("inventoryId"), null);
  assert.equal(query.get("page"), "2");
  assert.equal(query.get("pageSize"), "50");
  assert.equal(query.get("order"), "cost-desc");
  params.append("sn", "a");
  params.append("sn", "b");
  const exact = requestParams(inventoryRequest(inventoryScope(params)));
  assert.deepEqual(exact.getAll("sn"), ["A", "B"]);
  assert.equal(exact.has("search"), false);
  assert.equal(exact.has("page"), false);
});

test("scanner counts raw lines before deduplication and merges machine aliases inside the ID-scoped warehouse", () => {
  assert.equal(batchRequest("a\n".repeat(101), "w-1"), null);
  assert.equal(batchRequest(" ；,\n ", "w-1"), null);
  const input = "snA，CODE-a;SnA\tB\nC";
  const batch = requestParams(batchRequest(input, "w-1"));
  assert.equal(batch.get("warehouseId"), "w-1");
  assert.equal(batch.get("status"), "all");
  assert.deepEqual(batch.getAll("sn"), ["SNA", "CODE-A", "B", "C"]);
  const rows = [
    { sn: "snA", code: "code-a", warehouse: "同名仓", warehouseId: "w-1" },
    { sn: "B", code: "", warehouse: "同名仓", warehouseId: "w-1" },
    { sn: "C", code: "", warehouse: "同名仓", warehouseId: "w-2" },
  ];
  const scan = lookupBatch(rows, input, "w-1");
  assert.deepEqual(scan, { count: 5, serials: ["SNA", "B"], missing: ["C"], duplicates: 1 });
  assert.deepEqual(mergeSerials(rows, ["CODE-A", "C"], scan.serials), ["SNA", "C", "B"]);
});

test("deselect current page preserves selections from other pages and warehouses", () => {
  const first = changeSelection([], ["inv-1", "inv-2"], true);
  const second = changeSelection(first, ["inv-2", "inv-3"], true);
  assert.deepEqual(second, ["inv-1", "inv-2", "inv-3"]);
  assert.deepEqual(changeSelection(second, first, false), ["inv-3"]);
  assert.deepEqual(first, ["inv-1", "inv-2"]);
  assert.equal(inventoryCapability({ reservation: "nonstandard-no", reservationType: "transfer", business: [] }), "调拨占用");
  assert.equal(inventoryCapability({ reservation: "DB-1", reservationType: "after_sale", business: [] }), "换货预留");
});

test("viewer layouts gain the price in its default position without losing custom settings or selection boundaries", () => {
  const legacy = defaultSettings.columns.filter(column => column.key !== "purchasePrice");
  const viewer = restoreColumns({ columns: legacy }, { viewer: true });
  assert.deepEqual(viewer, defaultSettings);
  const layout = columnLayout(viewer.columns, 400, false);
  assert.equal(layout.scrollPadding.scrollPaddingLeft, layout.columns[0].size);
  assert.equal(layout.columns[0].offset.left, 0);
  const customized = legacy.map(column => column.key === "serial" ? { ...column, width: 173, freeze: "right" } : column);
  const upgraded = restoreColumns({ density: "compact", columns: customized }, { viewer: true });
  assert.equal(upgraded.density, "compact");
  assert.deepEqual(upgraded.columns.filter(column => column.key !== "purchasePrice"), customized);
  const hidden = viewer.columns.map(column => column.key === "purchasePrice" ? { ...column, visible: false } : column);
  assert.deepEqual(restoreColumns({ columns: hidden }, { viewer: true }).columns, hidden);
});

test("column preferences ignore unknown or duplicate fields and clamp widths", () => {
  const saved = { density: "compact", columns: [
    { key: "sn", visible: true, width: 4 }, { key: "sn", visible: true, width: 98 },
    { key: "brand", visible: true, width: 799 }, { key: "unknown", visible: true },
  ] };
  const restored = restoreColumns(saved);
  assert.equal(restored.density, "compact");
  assert.deepEqual(visibleColumns(restored.columns).map(({ key, width }) => [key, width]), [["sn", 75], ["brand", 600]]);
});
