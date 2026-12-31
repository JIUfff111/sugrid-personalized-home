import assert from "node:assert/strict";
import test from "node:test";
import { apply, definitionsPath, fixture, paused, undo } from "./inventory-actions-fixture.mjs";

const external = { locationType: "external", location: "演示厅", responsiblePerson: "客户", businessCapabilities: { ...paused, transfers: true } };
const restore = { targetType: "warehouse", confirmedReturned: true, resultNote: "已收回" };

test("status definitions, permission checks and eligible-only confirmation handle occupied inventory and stale defaults", async t => {
  const { request, db, preview, status } = fixture(t);
  const ids = ["a", "b", "reserved", "closed", "sold", "service"];
  for (const actor of ["manager", "blind", "viewer", null]) {
    await status({ action: "preview", inventoryIds: ids }, actor ? 403 : 401, actor);
    await request(definitionsPath, "POST", { name: "测试", operationId: "define" }, actor ? 403 : 401, actor);
  }
  await status({ action: "preview", inventoryIds: Array.from({ length: 101 }, (_, i) => String(i)) }, 400);
  await status({ action: "preview", inventoryIds: ["a", "a"] }, 400);
  const scanned = await status({ action: "resolve", serials: [" SN-a", "SC-A", "missing", "SC-reserved"] });
  assert.deepEqual(scanned.eligible.map(row => row.id), ["a"]);
  assert.deepEqual(scanned.blocked.map(row => row.id), ["missing", "reserved"]);
  const mixed = await preview(ids);
  assert.deepEqual(mixed.eligible.map(row => row.id), ["a", "b"]);
  assert.match(mixed.blocked[0].reason, /SH-0321/);
  assert.equal(mixed.blocked[1].sn, undefined);
  assert.match(mixed.blocked[2].reason, /已售/);
  assert.match(mixed.blocked[3].reason, /暂存/);
  const original = mixed.definitions[0];
  const changed = await request(definitionsPath, "PATCH", { id: original.id, operationId: "change", expectedRevision: original.revision, allowStockOperations: true });
  assert.equal(changed.allowStockOperations, true);
  assert.equal((await status(apply(mixed, "stale"), 409)).details.definitionChanged, true);
  await request(definitionsPath, "POST", { name: "外借测试", operationId: "define" }, 409);
  const created = await request(definitionsPath, "POST", { name: "维修", color: "#bb0055", operationId: "define", isActive: false }, 201);
  assert.equal(created.isActive, false);
  const eligible = await preview(ids);
  assert.equal(eligible.definitions.length, 1);
  await status(apply(eligible, "invalid", { businessCapabilities: { sales: true } }), 400);
  const payload = apply(eligible, "confirm");
  const receipt = await status(payload);
  assert.deepEqual(receipt.inventoryIds, ["a", "b"]);
  assert.deepEqual(receipt, await status(payload));
  await status({ ...payload, reason: "修改" }, 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 2);
  const list = await request("inventory?status=current_stock");
  assert.deepEqual(list.items.find(item => item.id === "a").business, ["paused"]);
  assert.equal(list.items.find(item => item.id === "reserved").status, "in_stock");
  assert.equal((await request(`${definitionsPath}?active=1`)).items[0].machineCount, 2);
});

test("register, mixed transition, recovery and undo preserve original status intervals and physical positions", async t => {
  const { request, db, preview, status } = fixture(t);
  const one = await preview(["a"]);
  await status(apply(one, "ext", { ...external, responsiblePerson: "" }), 400);
  const first = await status(apply(one, "ext", external));
  const previous = db.prepare("SELECT * FROM inventory_status_records WHERE inventoryId='a'").get();
  assert.equal(previous.id, first.expectedRecordIds.a);
  assert.equal(first.items[0].destination, "external");
  assert.deepEqual((await request("inventory?status=external")).items[0].business, ["transfers"]);
  assert.equal((await preview(["a"], "undo", "second")).blocked.length, 1);
  const both = await preview(["a", "b"]);
  await status(apply(both, "change"), 400);
  await status(apply(both, "restore", restore), 409);
  const mixed = await status(apply(both, "change", { resultNote: "两机同时检修" }));
  assert.equal(mixed.items.every(row => row.destination === "current_stock"), true);
  await status(undo(mixed, "other"), 409, "second");
  const back = await status(undo(mixed, "undo"));
  assert.deepEqual(back.items.map(row => row.destination), ["external", "current_stock"]);
  assert.deepEqual(db.prepare("SELECT * FROM inventory_status_records WHERE inventoryId='a' AND closedAt IS NULL").get(), previous);
  assert.equal((await preview(["a"], "undo")).blocked.length, 1);
  const again = await preview(["a"]);
  await status(apply(again, "restore", { ...restore, confirmedReturned: false }), 400);
  const restored = await status(apply(again, "restore", restore));
  assert.equal(restored.items[0].currentStatusRecordId, null);
  assert.ok(Object.values(restored.items[0].businessCapabilities).every(Boolean));
  const undone = await status(undo(restored, "undo-restore"));
  assert.equal(undone.expectedRecordIds.a, previous.id);
  assert.deepEqual(undone.items[0].businessCapabilities, external.businessCapabilities);
  assert.equal((await request("inventory?status=external")).items[0].id, "a");
  assert.equal((await request("inventory?status=current_stock&inventoryId=b")).items[0].date, "2026-12-01");
});

test("a single stale device or a failed second ledger insert aborts all statuses and the operation receipt", async t => {
  const { db, preview, status } = fixture(t);
  const original = await preview(["a", "b"]);
  db.exec("UPDATE inventory SET ram='32GB' WHERE id='b'");
  const stale = await status(apply(original, "stale"), 409);
  assert.deepEqual(stale.details.blocked.map(row => row.id), ["b"]);
  const data = apply(await preview(["a", "b"]), "two");
  db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON inventory_movements WHEN NEW.inventoryId='b'
    BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  await status(data, 500);
  for (const table of ["inventory_status_records", "inventory_movements", "operation_receipts"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0);
  }
  db.exec("DROP TRIGGER fail_second");
  const both = await status(data);
  await status(apply(await preview(["b"]), "newer", { ...external, resultNote: "转出" }));
  await status(undo(both, "undo"), 409);
  assert.equal((await preview(["a"])).eligible[0].currentStatusRecordId, both.expectedRecordIds.a);
});

test("later corrections prevent an undo even if the status ledger is still the latest movement", async t => {
  const { request, status, preview } = fixture(t);
  const registered = await status(apply(await preview(["a"]), "register", { action: "register" }));
  const prior = await request("inventory/edit?inventoryId=a");
  await request("inventory/edit", "POST", { inventoryId: "a", expectedSn: prior.fields.sn,
    operationId: "correct", expectedRevision: prior.revision, fields: { remark: "调整记录" } });
  await status(undo(registered, "undo"), 409);
  const visible = await preview(["a"]);
  assert.equal(visible.eligible[0].undoMovementId, null);
  assert.equal((await preview(["a"], "undo")).blocked.length, 1);
  const changed = await status(apply(visible, "transition", { action: "transition", ...external, resultNote: "已核实" }));
  assert.equal(changed.items[0].destination, "external");
  assert.equal((await status(undo(changed, "revert"))).items[0].currentStatusRecordId, registered.expectedRecordIds.a);
});

test("corrections use expected SN, preserve purchase identity and expose price history to read-only viewers", async t => {
  const { request, db } = fixture(t);
  const edit = (id, user = "admin", expected = 200) => request(`inventory/edit?inventoryId=${id}`, "GET", undefined, expected, user);
  const save = (body, expected = 200, user = "admin") => request("inventory/edit", "POST", body, expected, user);
  await edit("c", "manager", 404);
  const initial = await edit("a", "manager");
  const payload = { inventoryId: "a", expectedRevision: initial.revision, expectedSn: "SN-a", operationId: "edit",
    fields: { sn: "NEW-A", itemNumber: "NEW-1", purchasePrice: 3456.78, remark: "补录" } };
  await save(payload, 403, "second");
  await save(payload, 403, "viewer");
  await save({ ...payload, expectedSn: "wrong" }, 409);
  await save({ ...payload, fields: { sn: "sn-B" } }, 409);
  await save({ ...payload, fields: { itemNumber: "SC-B" } }, 409);
  await save({ ...payload, fields: { brand: "未知品牌" } }, 400);
  await save({ ...payload, fields: { warehouseId: "west" } }, 400);
  const modified = await save(payload, 200, "manager");
  assert.equal(modified.changed, true);
  assert.deepEqual(await save(payload, 200, "manager"), modified);
  await save({ ...payload, operationId: "stale" }, 409);
  const after = await edit("a");
  assert.equal(after.history.length, 1);
  assert.equal(after.history[0].beforeData.purchasePrice, 3200);
  assert.equal(after.fields.purchasePrice, 3456.78);
  assert.deepEqual(db.prepare("SELECT sn,itemNumber,purchasePrice FROM purchase_items WHERE id='a'").get(),
    { sn: "SN-a", itemNumber: "NEW-1", purchasePrice: 3200 });
  const viewer = await edit("a", "viewer");
  assert.equal(viewer.canEdit, false);
  assert.equal(viewer.canChangeAsset, false);
  assert.equal(viewer.fields.purchasePrice, 3456.78);
  assert.equal(viewer.history[0].beforeData.purchasePrice, 3200);
  assert.equal(viewer.history[0].afterData.purchasePrice, 3456.78);
  db.exec("DELETE FROM user_warehouses WHERE userId='manager'");
  await save(payload, 403, "manager");
  const reserved = await edit("reserved");
  assert.equal(reserved.canChangeAsset, false);
  assert.ok(reserved.lockedFields.includes("sn"));
  const locked = { inventoryId: "reserved", expectedRevision: reserved.revision, expectedSn: "SN-reserved", operationId: "reserved" };
  await save({ ...locked, fields: { ram: "32GB" } }, 409);
  await save({ ...locked, fields: { remark: "换货已预留" } });
  assert.equal((await edit("reserved")).fields.remark, "换货已预留");
});

test("asset changes require the original RAM and storage, admin edit, ordinary stock and successful movement logging", async t => {
  const { db, request, status, preview } = fixture(t);
  const asset = (body, expectedShape, user) => request("inventory/asset-change", "POST", body, expectedShape, user);
  const current = await request("inventory/edit?inventoryId=a");
  const change = { inventoryId: "a", expectedRevision: current.revision, operationId: "asset", expectedRam: "16GB", expectedStorage: "512GB", ram: "32GB" };
  for (const user of ["manager", "second", "viewer"]) await asset(change, 403, user);
  await asset({ ...change, expectedStorage: "1TB" }, 409);
  await asset({ ...change, ram: "16GB" }, 400);
  await status(apply(await preview(["b"]), "state"));
  for (const inventoryId of ["b", "reserved", "sold"]) {
    const { revision } = await request(`inventory/edit?inventoryId=${inventoryId}`);
    await asset({ ...change, inventoryId, expectedRevision: revision }, 409);
  }
  db.exec("CREATE TRIGGER fault BEFORE INSERT ON inventory_movements BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await asset(change, 500);
  assert.equal((await request("inventory/edit?inventoryId=a")).fields.ram, "16GB");
  db.exec("DROP TRIGGER fault");
  const saved = await asset(change);
  assert.deepEqual(await asset(change), saved);
  assert.equal((await request("inventory/edit?inventoryId=a")).fields.ram, "32GB");
  assert.equal(db.prepare("SELECT ram FROM purchase_items WHERE id='a'").pluck().get(), "16GB");
  const events = db.prepare("SELECT snapshot FROM inventory_movements WHERE movementType='asset_change'").pluck().all();
  assert.equal(events.length, 1);
  assert.deepEqual(JSON.parse(events[0]).after, { ram: "32GB", storage: "512GB" });
});
