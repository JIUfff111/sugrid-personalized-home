import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./inventory-actions-fixture.mjs";
import { loadApi } from "./auth-loader.mjs";
import { addDevices, lineProfit, saleLookup, saleRequest, saleSelection, saleTotals, validPrice, warehouseChoices } from "../src/components/business/sale-entry.ts";

const management = "warehouses/management";

test("returning to a hidden work page discards stale totals even when the page missed the write notification", () => {
  const updates = loadApi()("@/components/original-home/workspace-updates");
  const paths = ["/api/sales/records?view=orders", "/api/sales/records?id=one", "/api/dashboard?period=thisMonth",
    "/api/inventory?status=current_stock", "/api/warehouses/management", "/api/purchase-catalog", "/api/account/sessions", null];
  const versions = () => paths.map(updates.workspaceRevision);
  const received = [];
  const hide = updates.subscribeToChanges(() => received.push(versions()));
  updates.channelsChanged();
  hide();
  updates.inventoryChanged();
  assert.deepEqual(received, [[1, 1, 0, 0, 0, 0, 0, 0]]);
  assert.deepEqual(versions(), [2, 2, 1, 1, 0, 0, 0, 0]);
  updates.warehousesChanged();
  assert.deepEqual(versions(), [3, 3, 2, 2, 1, 1, 0, 0]);
});

test("warehouse management checks role, reserved names, default and live references even on retry", async t => {
  const { request, db } = fixture(t);
  for (const role of ["manager", "viewer"]) {
    await request(management, "GET", undefined, 403, role);
    await request(management, "POST", {}, 403, role);
  }
  const sites = await request(management);
  const revise = (site, changes, expected = 200) => request(management, "PATCH", {
    id: site.id, operationId: `edit-${site.id}`, expectedUpdatedAt: site.updatedAt, ...changes,
  }, expected);
  await revise(sites[0], { name: "新总仓" }, 400);
  await revise(sites[0], { status: "disabled" }, 400);
  await revise(sites.find(site => site.id === "east"), { status: "disabled" }, 400);
  const create = { name: "临时周转仓", operationId: "create-site" };
  const added = await request(management, "POST", create, 201);
  assert.equal((await request(management, "POST", create, 201)).id, added.id);
  await request(management, "POST", { ...create, operationId: "duplicate" }, 409);
  await request(management, "POST", { ...create, name: "换了地址" }, 409);
  const updated = await revise(added, { name: "周转仓", address: "新楼", remark: "已核对" });
  assert.notEqual(updated.updatedAt, added.updatedAt);
  assert.equal(updated.code, added.code);
  await revise(added, { operationId: "stale", name: "旧资料" }, 409);
  await revise(updated, { operationId: "disable", status: "disabled" });
  assert.ok(!(await request("warehouses")).some(site => site.id === added.id));
  assert.equal((await request(management)).find(site => site.id === added.id).status, "disabled");
  assert.equal(db.prepare("SELECT warehouseName FROM warehouses WHERE id=?").pluck().get(added.id), "周转仓");
});

test("purchase → transfer → sale → cancellation keeps one device, rejects stale warehouse and reconciles dashboard", async t => {
  const { request, db } = fixture(t);
  const purchase = await request("purchase-orders", "POST", {
    status: "completed", operationId: "receive", supplierId: "vendor", warehouseId: "warehouse_main",
    purchaseDate: "2026-12-12", purchasedBy: "admin", items: [{ productType: "手机", brand: "松诚", model: "验收机",
      sn: "SCQA-1205", storage: "128GB", color: "蓝色", purchasePrice: 3200.5 }],
  }, 201);
  const [inventoryId] = purchase.inventoryIds;
  const channel = await request("sales-channels", "POST", { channelName: "门店", operationId: "new-channel" }, 201);
  const desk = await request(saleLookup("inventoryId", [], false).slice(5));
  assert.equal(desk.pageSize, 4);
  assert.equal(desk.channels[0].id, channel.id);
  const header = { channelId: channel.id, number: "X-102", date: "2026-12-28", tracking: "", remark: "" };
  const lookup = () => request(saleLookup("inventoryId", [inventoryId]).slice(5));
  const original = (await lookup()).items[0];
  assert.equal(original.itemNumber, "");
  const preview = await request("transfers", "POST", { action: "preview", inventoryIds: [inventoryId] });
  const target = (await request(management)).find(row => row.id === "west");
  const receipt = await request("transfers", "POST", { action: "create", operationId: "move", batches: preview.batches,
    revisions: preview.revisions, targetWarehouseId: target.id }, 201);
  await request(management, "PATCH", { id: target.id, operationId: "stop-west", expectedUpdatedAt: target.updatedAt, status: "disabled" }, 400);
  assert.equal((await lookup()).items.length, 0);
  let order = receipt.transfers[0];
  for (const action of ["approve", "start_transit", "complete"]) {
    order = await request("transfers", "PATCH", { id: order.id, operationId: action, expectedRevision: order.revision, action });
  }
  const originalLines = [{ item: original, price: "3800.10", note: "现场" }];
  const obsolete = { operationId: "sale", ...saleRequest(header, originalLines, channel.channelName) };
  await request("sales", "POST", obsolete, 409);
  const batch = await request(saleLookup("sn", [original.sn, original.sn.toLowerCase(), "无效"]).slice(5));
  const selected = saleSelection(batch, []);
  assert.deepEqual([selected.items.length, selected.rejected.length, selected.duplicates], [1, 1, 1]);
  const current = selected.items[0];
  assert.equal(current.warehouseId, "west");
  const lines = addDevices([{ ...originalLines[0], item: current }], [current]);
  assert.equal(lines.length, 1);
  assert.deepEqual(saleTotals(lines), { amount: 3800.1, cost: 3200.5, profit: 599.6 });
  const create = { operationId: "sale", ...saleRequest(header, lines, channel.channelName) };
  const sale = await request("sales", "POST", create, 201);
  assert.equal(sale.saleChannel, create.expectedChannelName);
  assert.deepEqual(await request("sales", "POST", create, 201), sale);
  const dashboard = async () => (await request("dashboard?period=custom&dateFrom=2026-12-28&dateTo=2026-12-28&warehouseId=west")).stats;
  const stats = await dashboard();
  assert.deepEqual([stats.inStock, stats.salesAmount, stats.salesProfit], [0, 3800.1, 599.6]);
  const detail = await request(`sales/records?id=${sale.id}`);
  assert.equal(detail.order.items[0].inventoryId, inventoryId);
  assert.ok(detail.movements.some(row => row.movementType === "sale" && row.inventoryId === inventoryId));
  await request("sales", "PATCH", { operationId: "cancel", id: sale.id, action: "cancel", reason: "复核" });
  const restored = await dashboard();
  assert.deepEqual([restored.inStock, restored.inStockCost, restored.salesAmount], [1, 3200.5, 0]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE id=? AND warehouseId='west' AND supplierId='vendor'").pluck().get(inventoryId), 1);
});

test("sales and device timelines agree across SQLite, ISO, offset and unzoned historical timestamps", async t => {
  const { request, db } = fixture(t);
  const channel = await request("sales-channels", "POST", { channelName: "直营", operationId: "channel" }, 201);
  const device = (await request("sales?inventoryId=a")).items[0];
  const header = { channelId: channel.id, number: "OUT-01", date: "2026-12-28", tracking: "", remark: "" };
  const sale = await request("sales", "POST", {
    operationId: "sell", ...saleRequest(header, [{ item: device, price: "3500", note: "" }], channel.channelName),
  }, 201);
  await request("sales", "PATCH", { operationId: "cancel", id: sale.id, action: "cancel", reason: "复核" });
  db.exec(`
    UPDATE inventory_movements SET createdAt='2026-12-28 12:54:50' WHERE movementType IN ('sale', 'sale_cancel');
    INSERT INTO inventory_movements(id,inventoryId,movementType,createdAt) VALUES
      ('historical_start','a','purchase_in','2026-12-28 18:52:49'),
      ('opening_day','a','opening_balance','2026-12-27'),
      ('out','a','transfer_out','2026-12-28T12:37:39.163Z'),
      ('in','a','transfer_in','2026-12-28T20:39:04+08:00'),
      ('historical_check','a','asset_change','2026-12-28T20:50:17+0800');
  `);
  const { movements } = await request(`sales/records?id=${sale.id}`);
  const { events } = await request("inventory?status=all&inventoryId=a");
  assert.deepEqual(movements.map(row => [row.movementType, row.createdAt]), [
    ["sale_cancel", "2026-12-28 20:54:50"], ["sale", "2026-12-28 20:54:50"],
    ["asset_change", "2026-12-28 20:50:17"], ["transfer_in", "2026-12-28 20:39:04"],
    ["transfer_out", "2026-12-28 20:37:39"], ["purchase_in", "2026-12-28 18:52:49"],
    ["opening_balance", "2026-12-27"],
  ]);
  assert.deepEqual(events.map(row => [row.id, row.time]), movements.map(row => [row.id, row.createdAt]));
});

test("pricing allows explicit zero and preserves exact expected configuration when changing one field", () => {
  assert.ok(validPrice("0.00"));
  for (const price of ["", "-1", "NaN", "Infinity", "1.253"]) assert.equal(validPrice(price), false);
  const item = { id: "internal", sn: "SC-1", itemNumber: "", warehouseId: "site", ram: "8GB", storage: "512GB", purchasePrice: 400 };
  const request = saleRequest({ number: "one", channelId: "ch", date: "2026-12-28", remark: "", tracking: "" }, [
    { item, price: "0", note: "", change: { ram: "16GB", storage: "512GB" } },
  ], "门店");
  assert.equal(request.expectedChannelName, "门店");
  assert.deepEqual(JSON.parse(JSON.stringify(request.items[0])), {
    inventoryId: "internal", sellingPrice: 0, remark: "", expectedSn: "SC-1", expectedWarehouseId: "site",
    expectedPurchasePrice: 400, expectedRam: "8GB", expectedStorage: "512GB", assetChange: { ram: "16GB" },
  });
});

test("legacy costs round per device and historic warehouses with the same name remain distinguishable", () => {
  const line = { item: { purchasePrice: 100.125 }, price: "101" };
  assert.equal(lineProfit(line), 0.87);
  assert.equal(saleTotals([line, line]).profit, 1.74);
  const sites = warehouseChoices([
    { id: "old", code: "A", name: "周转仓", status: "disabled" },
    { id: "new", code: "B", name: "周转仓", status: "active" },
  ]);
  assert.deepEqual(sites, [{ id: "old", label: "周转仓 · A（已停用）" }, { id: "new", label: "周转仓 · B" }]);
});
