import assert from "node:assert/strict";
import test from "node:test";
import { apply, fixture, paused } from "./inventory-actions-fixture.mjs";

const targetWarehouseId = "west";

function workspace(t) {
  const context = fixture(t);
  const { request } = context;
  const post = (body, expected, user) => request("transfers", "POST", body, expected, user);
  const preview = (inventoryIds, user) => post({ action: "preview", inventoryIds }, 200, user);
  const submit = (preview, operationId, expected = 201, user) => post({ action: "create", batches: preview.batches,
    targetWarehouseId, operationId, revisions: preview.revisions, remark: "西仓备货" }, expected, user);
  const advance = (order, action, operationId, expected, user) => request("transfers", "PATCH",
    { id: order.id, action, expectedRevision: order.revision, operationId }, expected, user);
  return { ...context, post, check: preview, submit, advance };
}

test("transfer preview respects assigned sources, hides unauthorized details and validates blocked items and limits", async t => {
  const { request, db, post, check, submit, advance } = workspace(t);
  for (const user of ["blind", "viewer", null]) await request("transfers", "GET", undefined, user ? 403 : 401, user);
  const options = await request("transfers?resource=machines&search=SN-", "GET", undefined, 200, "manager");
  assert.ok(options.items.every(row => row.sourceWarehouseId === "east"));
  assert.equal(options.targets.length, 3);
  assert.ok(options.targets.some(row => row.id === "west"));
  const checked = await check(["a", "c", "reserved", "service", "sold", "closed"], "manager");
  assert.deepEqual(checked.items.map(row => row.eligible), [true, false, false, false, false, false]);
  assert.equal(checked.items[1].id, "c");
  for (const row of [checked.items[1], checked.items[5]]) {
    assert.equal(row.sn + row.brand + row.model + row.itemNumber + row.sourceWarehouseName + row.sourceWarehouseId + row.revision, "");
  }
  assert.match(checked.items[2].reason, /预留/);
  assert.match(checked.items[3].reason, /售后/);
  assert.match(checked.items[4].reason, /已售/);
  await submit(checked, "blocked", 409, "manager");
  await submit(await check(["c"]), "forbidden", 403, "manager");
  await post({ action: "preview", inventoryIds: ["a", "a"] }, 400);
  await post({ action: "preview", inventoryIds: Array.from({ length: 201 }, (_, index) => String(index)) }, 400);
  await post({ action: "preview", batches: Array.from({ length: 51 }, (_, index) => ({ sourceWarehouseId: "east", inventoryIds: [String(index)] })) }, 400);
  await post({ action: "preview", inventoryIds: ["a"], targetWarehouseId: "east" }, 400);
  await post({ action: "preview", inventoryIds: ["a"], targetWarehouseId: "closed" }, 400);
  const changed = await post({ action: "preview", batches: [{ sourceWarehouseId: "west", inventoryIds: ["a"] }] });
  assert.match(changed.items[0].reason, /所属仓库/);
  const one = await check(["a"], "manager");
  const created = await submit(one, "create", 201, "manager");
  assert.deepEqual(await submit(one, "create", 201, "manager"), created);
  const [order] = created.transfers;
  assert.deepEqual(order.actions, []);
  await advance(order, "approve", "blocked-admin", 403, "manager");
  db.exec("DELETE FROM user_warehouses WHERE userId='manager'");
  await submit(one, "create", 403, "manager");
  await request(`transfers?id=${order.id}`, "GET", undefined, 404, "manager");
  assert.equal((await request("transfers", "GET", undefined, 200, "manager")).total, 0);
});

test("cross-warehouse applications split by source, lock stock until dispatch and move only on receipt", async t => {
  const { request, db, preview, check, status, submit, advance } = workspace(t);
  const ext = { locationType: "external", location: "展示厅", responsiblePerson: "客户" };
  await status(apply(await preview(["b"]), "pause", ext));
  assert.match((await check(["b"])).items[0].reason, /未开放调拨/);
  await status(apply(await preview(["b"]), "allow", { ...ext, resultNote: "可调拨", businessCapabilities: { ...paused, transfers: true } }));
  const selected = await check(["a", "b", "c"]);
  assert.deepEqual(selected.targets.map(row => row.id), ["west"]);
  assert.deepEqual(selected.batches, [{ sourceWarehouseId: "east", inventoryIds: ["a", "b"] }, { sourceWarehouseId: "warehouse_main", inventoryIds: ["c"] }]);
  const first = await submit(selected, "submit");
  const [east, main] = first.transfers;
  assert.notEqual(east.transferNo, main.transferNo);
  assert.deepEqual(east.actions, ["approve", "reject", "cancel"]);
  assert.deepEqual((await request(`transfers?transferNo=${east.transferNo}`)), east);
  assert.equal((await request("transfers?search=sn-B")).items[0].itemCount, 2);
  assert.equal((await request("transfers?status=pending&page=100&pageSize=1")).page, 2);
  assert.equal((await request("transfers?status=pending", "GET", undefined, 200, "manager")).total, 1);
  await submit(selected, "duplicate-submit", 409);
  const locked = (await request("inventory?status=current_stock&inventoryId=a")).items[0];
  assert.equal(locked.reservation, east.transferNo);
  assert.deepEqual(locked.business, []);
  assert.equal((await preview(["a"])).blocked.length, 1);
  const edit = await request("inventory/edit?inventoryId=a");
  assert.equal(edit.canChangeAsset, false);
  await request("inventory/edit", "POST", { inventoryId: "a", operationId: "edit", expectedSn: "SN-a", expectedRevision: edit.revision, fields: { sn: "other" } }, 409);
  await advance(east, "complete", "skip", 409);
  const approved = await advance(east, "approve", "approve");
  assert.deepEqual(await advance(east, "approve", "approve"), approved);
  assert.equal(approved.status, "approved");
  await advance(east, "reject", "stale", 409);
  const shipped = await advance(approved, "start_transit", "ship");
  assert.equal(shipped.status, "in_transit");
  assert.deepEqual(shipped.actions, ["complete"]);
  await advance(shipped, "cancel", "cancel", 409);
  const road = await request("inventory?status=in_transit");
  assert.equal(road.total, 2);
  assert.ok(road.items.every(row => row.warehouseId === "east" && row.days === null));
  db.exec(`CREATE TRIGGER fail_receive BEFORE INSERT ON inventory_movements WHEN NEW.inventoryId='b' AND NEW.movementType='transfer_in'
    BEGIN SELECT RAISE(ABORT,'fixture'); END`);
  await advance(shipped, "complete", "receive", 500);
  assert.equal((await request("inventory?status=in_transit")).total, 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_status_records WHERE inventoryId='b' AND closedAt IS NULL").pluck().get(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements WHERE movementType='transfer_in'").pluck().get(), 0);
  db.exec("DROP TRIGGER fail_receive");
  const complete = await advance(shipped, "complete", "receive");
  assert.deepEqual(await advance(shipped, "complete", "receive"), complete);
  assert.equal(complete.status, "completed");
  assert.equal((await request("inventory?status=in_transit")).total, 0);
  const west = await request("inventory?status=current_stock&warehouseId=west");
  assert.equal(west.total, 2);
  assert.ok(west.items.every(row => row.status === "in_stock" && row.days === 0 && row.business.length === 4));
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_status_records WHERE closedAt IS NULL").pluck().get(), 0);
  assert.deepEqual(db.prepare("SELECT movementType FROM inventory_movements WHERE inventoryId='b' ORDER BY rowid DESC LIMIT 3").pluck().all(),
    ["transfer_in", "custom_status_end", "transfer_out"]);
  assert.equal((await preview(["b"], "undo")).blocked.length, 1);
});

test("stale and failed applications roll back all batches, rejection and pre-shipment cancellation release machines", async t => {
  const { db, check, submit, advance } = workspace(t);
  const stale = await check(["a", "c"]);
  db.exec("UPDATE inventory SET storage='1TB' WHERE id='c'");
  const problem = await submit(stale, "request", 409);
  assert.deepEqual(problem.details.blocked.map(row => row.id), ["c"]);
  const valid = await check(["a", "c"]);
  db.exec("CREATE TRIGGER partial BEFORE INSERT ON transfer_items WHEN NEW.inventoryId='c' BEGIN SELECT RAISE(ABORT,'fixture'); END");
  await submit(valid, "request", 500);
  for (const table of ["transfers", "transfer_items", "operation_receipts"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0);
  db.exec("DROP TRIGGER partial");
  const [east, main] = (await submit(valid, "request")).transfers;
  assert.equal((await advance(east, "reject", "reject")).status, "rejected");
  const approved = await advance(main, "approve", "approve");
  await advance(approved, "reject", "reject-again", 409);
  assert.equal((await advance(approved, "cancel", "cancel")).status, "cancelled");
  assert.ok((await check(["a", "c"])).items.every(item => item.eligible));
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 0);
});

test("migration-era location defaults need confirmation, while a legacy shipment supports only its own receipt", async t => {
  const { db, check, request, preview, status, advance } = workspace(t);
  db.exec(`INSERT INTO inventory_status_records(id,inventoryId,definitionId,definitionSnapshot,reason,location,
      responsiblePerson,warehouseId,createdBy,createdAt,allowTransfers) VALUES
      ('old-a','a','loan','{}','','','','east','admin','2026-12-01',1),
      ('old-b','b','loan','{}','','','','east','admin','2026-12-01',1);
    UPDATE inventory SET status='custom',currentStatusRecordId='old-' || id WHERE id IN ('a','b');
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy)
      VALUES ('legacy','TR-LEGACY','east','west','in_transit','admin');
    INSERT INTO transfer_items(id,transferId,inventoryId,sn) VALUES ('line','legacy','b','SN-b')`);
  const old = await check(["a", "b"]);
  assert.match(old.items[0].reason, /位置待核实/);
  assert.match(old.items[1].reason, /占用/);
  const eligible = await preview(["a"]);
  assert.equal(eligible.eligible[0].destination, "unverified");
  await status(apply(eligible, "confirm", { resultNote: "实物已在仓", businessCapabilities: { ...paused, transfers: true } }));
  assert.equal((await check(["a"])).items[0].eligible, true);
  const order = await request("transfers?id=legacy");
  const receipt = await advance(order, "complete", "legacy-complete");
  assert.equal(receipt.status, "completed");
  assert.equal((await request("inventory?status=current_stock&warehouseId=west")).items[0].id, "b");
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements WHERE movementType='transfer_out'").pluck().get(), 0);
});
