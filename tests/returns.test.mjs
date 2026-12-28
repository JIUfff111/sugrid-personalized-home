import assert from "node:assert/strict";
import test from "node:test";
import { apply, fixture, paused } from "./inventory-actions-fixture.mjs";

const order = {
  operationId: "return-many", inventoryIds: ["b", "a"], supplierId: "vendor", returnReason: "规格不符",
  refundAmount: 6170.25, returnDescription: "分两批采购，整单寄回",
};

function setup(t) {
  const context = fixture(t);
  context.db.exec(`
    INSERT INTO suppliers(id,supplierName) VALUES ('another','其他供应商');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('po2','CG-2','ext2','vendor','供应商','2026-12-02','admin','admin',1),
      ('po3','CG-3','ext3','another','其他供应商','2026-12-03','admin','admin',1);
    UPDATE purchase_items SET purchaseOrderId='po2' WHERE id='b';
    UPDATE purchase_items SET purchaseOrderId='po3' WHERE id='c';
    UPDATE inventory SET purchaseOrderId='po2',warehouseId='west',itemNumber=NULL WHERE id='b';
    UPDATE inventory SET purchaseOrderId='po3',supplierId='another',supplierName='其他供应商' WHERE id='c';
    INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,movementType)
      VALUES ('transfer','b','west','east','west','transfer_in');
  `);
  return context;
}

test("supplier returns use the original supplier across warehouses and purchase orders, with atomic completion and replay", async t => {
  const { db, request } = setup(t);
  for (const user of [null, "manager", "viewer"]) {
    await request("returns?lookup=1", "GET", undefined, user ? 403 : 401, user);
    await request("returns", "POST", order, user ? 403 : 401, user);
  }
  const choices = await request("returns?resource=sources");
  assert.equal(choices.suppliers.length, 2);
  const found = await request("returns?lookup=1&supplierId=vendor&sn=SN-b&sn=SC-a&sn=SN-A&sn=SC-c&sn=missing&sn=SN-reserved");
  assert.deepEqual(found.items.map(item => [item.id, item.purchaseOrderNo]), [["b", "CG-2"], ["a", "CG-1"]]);
  assert.equal(found.duplicates, 1);
  assert.match(found.rejected[0].reason, /其他供应商/);
  assert.match(found.rejected[2].reason, /SH-0321/);
  assert.equal((await request("returns?lookup=1&search=CG-2")).items[0].warehouseId, "west");
  const expected = found.items.map(({ id, sn, warehouseId, purchasePrice, purchaseOrderId }) => ({ id, sn, warehouseId, purchasePrice, purchaseOrderId }));
  const submit = { ...order, expected };
  const result = await request("returns", "POST", submit, 201);
  assert.deepEqual(await request("returns", "POST", submit, 201), result);
  assert.deepEqual(result.items.map(row => row.purchaseOrderId), ["po2", "po"]);
  assert.equal(result.refundAmount, 6170.25);
  assert.equal((await request("returns?search=SN-A&status=returning")).items[0].itemCount, 2);
  assert.equal((await request("dashboard")).stats.pendingReturnCount, 1);
  assert.equal((await request("inventory?status=returning")).total, 2);
  await request("returns", "POST", { ...submit, refundAmount: 0 }, 409);
  await request("returns", "POST", { ...submit, operationId: "another" }, 409);
  const finish = { id: result.id, operationId: "done", action: "complete" };
  db.exec("UPDATE inventory SET status='sold' WHERE id='a'");
  await request("returns", "PATCH", finish, 409);
  assert.equal(db.prepare("SELECT status FROM inventory WHERE id='b'").pluck().get(), "returning");
  assert.equal(db.prepare("SELECT count(*) FROM inventory_movements WHERE movementType='supplier_return'").pluck().get(), 0);
  db.exec("UPDATE inventory SET status='returning' WHERE id='a'");
  const done = await request("returns", "PATCH", finish);
  assert.equal(done.status, "completed");
  assert.deepEqual(await request("returns", "PATCH", finish), done);
  await request("returns", "PATCH", { ...finish, operationId: "repeat" }, 409);
  assert.equal((await request("dashboard")).stats.pendingReturnCount, 0);
  assert.equal((await request("inventory?status=returned")).total, 2);
  assert.equal(db.prepare("SELECT count(*) FROM inventory_movements WHERE movementType='supplier_return'").pluck().get(), 2);
  assert.equal((await request("returns?status=completed&search=CG-1")).total, 1);
});

test("return validation does not reserve a partial batch, and an external custody record can allow only supplier returns", async t => {
  const { request, db, status, preview } = setup(t);
  for (const changes of [{ inventoryIds: ["a", "c"] }, { inventoryIds: ["a", "a"] }, { returnReason: "  " },
    { refundAmount: -1 }, { refundAmount: 0.001 }, { refundAmount: null }]) {
    await request("returns", "POST", { ...order, ...changes }, 400);
  }
  for (const changes of [{ inventoryIds: ["a", "reserved"] }, { inventoryIds: ["a", "SC-b"] }, { expected: [] }]) {
    await request("returns", "POST", { ...order, ...changes }, 409);
  }
  assert.equal((await request("returns")).total, 0);
  const draft = apply(await preview(["a"]), "outside", { locationType: "external", location: "检测中心", responsiblePerson: "测试员",
    businessCapabilities: { ...paused, supplierReturns: true } });
  await status(draft);
  assert.equal((await request("sales?sn=SN-a")).items.length, 0);
  assert.equal((await request("returns?lookup=1&sn=SN-a")).items.length, 1);
  const created = await request("returns", "POST", { ...order, inventoryIds: ["a"], refundAmount: 0 }, 201);
  db.prepare(`UPDATE return_orders SET items=json_remove(items,'$[0].purchaseOrderId','$[0].purchaseOrderNo') WHERE id=?`).run(created.id);
  assert.equal((await request(`returns?id=${created.id}`)).items[0].purchaseOrderNo, "CG-1");
  await request("returns", "PATCH", { id: created.id, action: "complete", operationId: "completed" });
  assert.equal(db.prepare("SELECT closingReferenceId FROM inventory_status_records WHERE inventoryId='a'").pluck().get(), created.id);
  assert.equal(db.prepare("SELECT currentStatusRecordId FROM inventory WHERE id='a'").pluck().get(), null);
});
