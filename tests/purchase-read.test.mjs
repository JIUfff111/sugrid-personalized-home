import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id, username, realName, password, role, status)
      VALUES ('buyer', 'experience-qa', '采购员', '', 'admin', 'active');
    INSERT INTO suppliers(id, supplierName, createdBy) VALUES ('x','甲公司','buyer'),('y','乙公司','buyer');
    INSERT INTO purchase_orders(id, purchaseNo, supplierOrderNo, supplierId, supplierName, purchaseDate, purchasedBy,
      totalAmount, totalQuantity, isInbounded, createdBy, deleted) VALUES
      ('db/a&b','CG-1221-08','EXT-100','x','甲公司','2026-11-01','buyer',3200.50,2,0,'buyer',0),
      ('CG-1221-08','CG-REAL','EXT-200','y','乙公司','2026-11-02','buyer',2800,1,1,'buyer',0),
      ('legacy','CG-OLD','EXT-300','x','甲公司','2026-10-29','buyer',0,0,0,'buyer',0),
      ('removed','CG-REMOVED','EXT-400','x','甲公司','2026-11-04','buyer',2000,1,0,'buyer',1);
    INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,itemNumber,
      purchasePrice,color,remark,deleted)
      VALUES ('line1','db/a&b','笔记本电脑','ThinkPad','X1','i5','16GB','512GB','14','__draft_123',NULL,0,NULL,NULL,0),
        ('line2','db/a&b','手机','苹果','iPhone 15','','','256GB','','Serial-2','SC-42',3200.50,'蓝色',NULL,0),
        ('line3','CG-1221-08','手机','苹果','iPhone 14','','','128GB','','Serial-3','SC-43',2800,'黑色',NULL,0),
        ('line4','db/a&b','手机','苹果','iPhone 13','','','128GB','','deleted-scan','SC-44',1000,'白色',NULL,1);
    INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,
      storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate)
      SELECT 'inventory-3',purchaseOrderId,id,'warehouse_main','corrected-sn',productType,brand,model,cpu,ram,
        storage,screen,purchasePrice,'y','乙公司','in_stock','2026-11-02' FROM purchase_items WHERE id='line3';
  `);
  db.pragma("query_only = ON");
  let identity;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => identity },
  });
  const route = load("@/app/api/purchase-orders/route");
  assert.deepEqual(Object.keys(route).sort(), ["DELETE", "GET", "PATCH", "POST"]);
  return async function get(values, expected = 200, role = "admin") {
    identity = role && { role, id: "buyer", status: "active" };
    const request = new Request(`http://localhost/api/purchase-orders?${new URLSearchParams(values)}`);
    const response = await route.GET(request);
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, expected === 200);
    return result.success ? result.data : result.error;
  };
}

test("purchase lists and details require an admin and reject invalid filter combinations", async t => {
  const get = fixture(t);
  for (const params of [{}, { id: "db/a&b" }]) {
    await get(params, 401, null);
    await get(params, 403, "viewer");
    await get(params, 403, "warehouse_manager");
  }
  for (const params of [
    { id: " " }, { isInbounded: "pending" }, { sortBy: "constructor" }, { sortDir: "sideways" },
    { amountMin: "-1" }, { amountMax: "nan" }, { amountMin: "1", amountMax: "0" },
    { purchaseDateFrom: "2026-02-29" }, { purchaseDateFrom: "2026-12-02", purchaseDateTo: "2026-12-01" },
  ]) assert.equal((await get(params, 400)).code, "VALIDATION_ERROR");
});

test("whole-order totals keep off-page rows, search can match a single device, placeholders stay hidden", async t => {
  const get = fixture(t);
  const pending = await get({ isInbounded: "0", pageSize: "1", sortBy: "totalAmount", sortDir: "asc" });
  assert.deepEqual(pending.summary, { orderCount: 2, machineCount: 2, totalAmount: 3200.5, draftCount: 2 });
  assert.equal(pending.totalPages, 2);
  assert.equal(pending.items[0].id, "legacy");
  assert.equal(pending.items[0].sample, null);
  assert.deepEqual(pending.suppliers.map(row => row.id).sort(), ["x", "y"]);
  const last = await get({ isInbounded: "0", pageSize: "1", page: "99", sortBy: "purchaseDate", sortDir: "asc" });
  assert.equal(last.page, 2);
  assert.equal(last.items[0].sample.sn, "");
  const range = { purchaseDateFrom: "2026-11-01", purchaseDateTo: "2026-11-01", amountMin: "3200.5", amountMax: "3200.5" };
  for (const search of ["serial-2", "sc-42", "苹果 iPhone 15", "蓝色", "甲公司", "ext-100", "CG-1221-08"]) {
    const list = await get({ ...range, supplierId: "x", search });
    assert.equal(list.total, 1);
    assert.equal(list.items[0].id, "db/a&b");
    assert.equal(list.summary.machineCount, 2);
    assert.equal(list.summary.totalAmount, 3200.5);
    if (list.items[0].sample.matched) assert.equal(list.items[0].sample.id, "line2");
  }
  for (const search of ["__draft_", "deleted-scan", "CG-REMOVED", "%", "_"]) assert.equal((await get({ search })).total, 0);
  assert.equal((await get({ supplierId: "y", search: "SC-42" })).total, 0);
  assert.equal((await get({ isInbounded: "1" })).items[0].id, "CG-1221-08");
});

test("internal IDs take precedence over colliding purchase numbers and line IDs survive an inventory SN correction", async t => {
  const get = fixture(t);
  const draft = await get({ id: "db/a&b" });
  assert.equal(draft.purchaseNo, "CG-1221-08");
  assert.equal(draft.purchasedByName, "采购员");
  assert.deepEqual(draft.items.map(item => [item.id, item.sn, item.inventoryId]), [["line1", "", null], ["line2", "Serial-2", null]]);
  const inbound = await get({ id: draft.purchaseNo });
  assert.equal(inbound.purchaseNo, "CG-REAL");
  assert.equal(inbound.items[0].inventoryId, "inventory-3");
  assert.equal(inbound.items[0].sn, "Serial-3");
  assert.equal(inbound.items[0].inventoryWarehouseName, inbound.warehouseName);
  assert.equal((await get({ id: "removed" }, 404)).code, "NOT_FOUND");
  await get({ id: "CG-REAL" }, 404);
});
