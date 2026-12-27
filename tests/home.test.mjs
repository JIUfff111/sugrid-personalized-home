import assert from "node:assert/strict";
import test from "node:test";
import { entries, entryHref, resolveEntry, groups, shortcuts, alerts, workTarget } from "../src/components/original-home/home-entries.ts";
import { bindDraft, pageAddresses, removePages, restorePages, scopeInventory, visitPage } from "../src/components/original-home/work-pages.ts";
import { archives, findDevices, inventoryTotal, warehouseOptions } from "../src/components/original-home/inventory-totals.ts";
import { hasInventoryFilters, inventoryHref, inventoryScope, lookupBatch, matchDevices, mergeSerials } from "../src/components/business/inventory-view.ts";
import { checkWidth, clampWidth, columnLayout, defaultSettings, detailWidth, toggleColumn, visibleColumns } from "../src/components/business/stock-columns.ts";

test("one list keeps all inventory conditions and the purchase list stays separate from each editor", () => {
  const inventory = workTarget("/inventory?status=all&sn=SC-1028&sn=SC-1251&page=2");
  let state = visitPage(restorePages([]), workTarget("/orders"));
  state = visitPage(state, workTarget("/orders?status=pending&orderNumber=CG-1221-08"));
  state = visitPage(state, workTarget("/orders?action=new&orderNumber=CG-1221-08&review=1"));
  state = visitPage(state, workTarget("/orders?action=new"));
  state = visitPage(state, workTarget("/inventory?status=current_stock"));
  state = visitPage(state, inventory);
  assert.deepEqual(state.pages.map(page => page.id), ["inventory", "purchase", "draft:CG-1221-08", "orders"]);
  assert.deepEqual(state.pages.map(page => page.href), [inventory.href, "/orders?action=new", "/orders?action=new&orderNumber=CG-1221-08", "/orders?status=pending"]);
  assert.equal(visitPage(state, inventory), state);
  state = visitPage(state, workTarget("/original-home"));
  assert.equal(state.current, undefined);
  assert.equal(state.pages[0].href, inventory.href);
  assert.equal(workTarget("/inventory?view=transfers"), undefined);
  assert.equal(workTarget("/inventory?tab=history"), undefined);
  assert.equal(workTarget("//example.com/orders"), undefined);
});

test("first save binds the same mounted editor to its number and closing clean pages protects changes", () => {
  const blank = workTarget("/orders?action=new");
  const draft = workTarget("/orders?action=new&orderNumber=CG-1221-08");
  const list = workTarget("/orders");
  let state = visitPage(restorePages([list, list]), blank);
  const editor = state.pages[0];
  editor.dirty = true;
  state = bindDraft(state, draft);
  assert.equal(state.pages[0].position, editor.position);
  assert.equal(state.pages[0].dirty, false);
  assert.equal(state.current, draft.id);
  state = visitPage(state, blank);
  state.pages[0].dirty = true;
  state = visitPage(state, list);
  assert.deepEqual(state.pages.map(page => page.id), [list.id, blank.id, draft.id]);
  const addresses = pageAddresses(state.pages);
  assert.deepEqual(addresses.hrefs, [list.href, draft.href, blank.href]);
  const restored = restorePages(addresses.hrefs.map(workTarget), addresses.recent);
  assert.ok(restored.pages.every(page => !page.mounted && !page.dirty));
  assert.deepEqual(restored.pages.map(page => page.id), [list.id, blank.id, draft.id]);
  state = removePages(state, state.pages.filter(page => !page.dirty).map(page => page.id));
  assert.deepEqual(state.pages.map(page => page.id), [blank.id]);
  assert.equal(state.pages[0].dirty, true);
});

test("explicit supplier, SKU and warehouse shortcuts keep distinct order inputs and respect a warehouse change", () => {
  const targets = [{ supplier: "恒信科技" }, { supplier: "远景数码" }, { manualSkuId: "x1" }, { manualSkuId: "elite" },
    { warehouseId: warehouseOptions[0] }, {}].map(query => workTarget(entryHref("purchase", query)));
  assert.equal(restorePages(targets).pages.length, targets.length);
  const draft = workTarget(entryHref("purchase", { orderNumber: "CG-1227-01" }));
  const state = bindDraft(visitPage(restorePages([]), targets[0]), draft);
  assert.equal(state.current, draft.id);
  const inventory = "/inventory?status=all&model=iPad&page=2&sn=A&sn=B";
  assert.equal(scopeInventory(inventory, ""), inventory);
  const scoped = scopeInventory(inventory, warehouseOptions[1]);
  assert.equal(scopeInventory(scoped, ""), "/inventory?status=all&sn=A&sn=B");
});

test("batch lookup uses the active warehouse and counts scans before removing duplicates", () => {
  const result = lookupBatch(archives, "mb14cn0826,SC-1028；sc-1028\tSC-1125\nunknown", warehouseOptions[0]);
  assert.deepEqual(result, { count: 5, serials: ["MB14CN0826"], missing: ["SC-1125", "UNKNOWN"], duplicates: 1 });
  assert.deepEqual(lookupBatch(archives, "sc-1028\n".repeat(100), "").serials, ["MB14CN0826"]);
  assert.deepEqual(lookupBatch(archives, "sc-1028\n".repeat(101), "").serials, []);
});

test("appending a scan merges a linked device number with its SN and retains the earlier query", () => {
  const previous = inventoryScope(new URLSearchParams("sn=sc-1028&sn=SC-1125&sn=UNKNOWN"));
  const added = lookupBatch(archives, "MB14CN0826,sc-1252", warehouseOptions[0]);
  assert.deepEqual(mergeSerials(archives, previous.serials, added.serials), [
    "MB14CN0826", archives.find(item => item.code === "SC-1125").sn, "UNKNOWN", "IPA11M1223",
  ]);
});

test("an empty destination can reveal matches elsewhere while retaining the same filters", () => {
  const params = new URLSearchParams("status=current_stock&sn=SC-1082&business=paused&customStatusId=外借测试&page=2");
  const scope = inventoryScope(params);
  assert.equal(hasInventoryFilters(scope), true);
  assert.equal(matchDevices(archives, scope).length, 0);
  const all = new URL(inventoryHref(params, { status: "all" }), "http://localhost").searchParams;
  assert.equal(all.has("page"), false);
  assert.deepEqual(inventoryScope(all), { ...scope, status: "all" });
  assert.deepEqual(matchDevices(archives, inventoryScope(all)).map(row => row.code), ["SC-1082"]);
  assert.equal(hasInventoryFilters(inventoryScope(new URLSearchParams("status=external&order=date-asc"))), false);
});

test("analysis preserves exact selections, paging and the intersection of state, destination and configuration", () => {
  const params = new URLSearchParams("status=all&page=2&customStatusId=检测中&customStatusId=外借测试&sn=SC-1082&sn=SC-1139");
  const report = new URL(inventoryHref(params, { analysis: true }), "http://localhost");
  report.searchParams.set("group", "联想");
  assert.equal(inventoryHref(report.searchParams), `/inventory?${params}`);
  const scope = inventoryScope(params);
  assert.equal(matchDevices(archives, scope).length, 2);
  assert.deepEqual(matchDevices(archives, { ...scope, status: "current_stock" }).map(item => item.code), ["SC-1139"]);
  assert.deepEqual(matchDevices(archives, { ...scope, config: "联想 32GB 恒信" }).map(item => item.code), ["SC-1082"]);
  assert.equal(matchDevices(archives, { ...scope, status: "sold" }).length, 0);
});

test("a rental return resets only continuous days, and a reservation is physically present but unavailable", () => {
  const returned = archives.find(item => item.code === "SC-1251");
  assert.deepEqual([returned.inboundDays, returned.days, returned.inbound.supplier], [14, 4, "远景数码"]);
  const held = archives.find(item => item.code === "SC-1252");
  assert.deepEqual([held.destination, held.reservation, held.business], ["在库", "SH-0321", []]);
  assert.deepEqual(archives.find(item => item.code === "SC-1082").business, ["paused"]);
});

test("stock columns keep detail and summary mutually exclusive and constrain widths", () => {
  const columns = defaultSettings.columns;
  assert.equal(columns.length, 29);
  assert.equal(visibleColumns(columns).length, 8);
  assert.deepEqual([clampWidth(20), clampWidth(1200)], [75, 600]);
  const expanded = toggleColumn(toggleColumn(columns, "sn"), "itemNumber");
  assert.equal(visibleColumns(expanded).some(column => column.key === "serial"), false);
  assert.deepEqual(visibleColumns(toggleColumn(expanded, "serial")), visibleColumns(columns));
});

test("default inventory rows fit a narrow desktop and wider layouts reserve a scrollable section between pins", () => {
  const fitted = columnLayout(defaultSettings.columns, 845);
  assert.equal(fitted.total, 845);
  assert.ok(fitted.columns.every(column => !column.offset));

  const columns = defaultSettings.columns.map(column => column.key === "remarks" ? { ...column, freeze: "right" } : column);
  const narrow = columnLayout(columns, 720);
  assert.deepEqual(narrow.columns[0].offset, { left: checkWidth });
  assert.deepEqual(narrow.columns.at(-1).offset, { right: detailWidth });
  assert.equal(narrow.scrollPadding.scrollPaddingLeft, checkWidth + narrow.columns[0].size);
  assert.equal(narrow.scrollPadding.scrollPaddingRight, detailWidth + narrow.columns.at(-1).size);
  const enlarged = columns.map(column => column.key === "machine" ? { ...column, width: 600 } : column);
  const resized = columnLayout(enlarged, 760);
  assert.equal(resized.columns[0].offset, undefined);
  assert.equal(resized.scrollPadding.scrollPaddingLeft, checkWidth);
  assert.deepEqual(resized.columns.at(-1).offset, { right: detailWidth });
});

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

test("reminders retain their specific order, ticket and review scope", () => {
  const links = alerts.map(item => new URL(entryHref(item.target, item.params), "http://localhost"));
  assert.deepEqual(links.map(link => resolveEntry(link.pathname, link.searchParams)), ["transfer", "rental", "rental", "service", "users"]);
  assert.deepEqual(links.map(link => Object.fromEntries(link.searchParams)), [
    { view: "transfers", transferId: "DB-1226-01" }, { orderKey: "order:ZL-1058" },
    { orderKey: "order:ZL-1023" }, { recordId: "SH-0328" }, { status: "pending" },
  ]);
  assert.equal(resolveEntry("/settings/print/preview", new URLSearchParams("ids=SC-1028,SC-1125")), "print");
  assert.equal(resolveEntry("/after-sales/stock", new URLSearchParams()), "serviceStock");
  assert.equal(resolveEntry("/sales/customer-return", new URLSearchParams()), "service");
});

test("archived machines can be located from related documents without appearing in stock pickers", () => {
  assert.equal(new Set(archives.map(item => item.code)).size, archives.length);
  for (const [sn, code] of [["MB13BK1204", "SC-1004"], ["MA15SL1028", "SC-1275"], ["IP15WH1203", "SC-1003"], ["MB16SG1206", "SC-1006"]]) {
    assert.deepEqual(findDevices(sn), []);
    assert.equal(findDevices(sn, "", true)[0].code, code);
  }
  assert.equal(findDevices("M4 Pro", warehouseOptions[0])[0].code, "SC-1028");
});
