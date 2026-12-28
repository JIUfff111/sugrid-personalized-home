import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const header = { supplierId: "vendor", warehouseId: "warehouse_main", purchasedBy: "采购员", purchaseDate: "2026-12-21" };
const laptop = { productType: "笔记本电脑", brand: "ThinkPad", model: "X1", cpu: "i5", ram: "16GB", storage: "512GB",
  sn: "X1001", purchasePrice: 3200, touchScreen: false, remark: "设备备注", skuRemark: "规格备注" };
const phone = { productType: "手机", brand: "苹果", model: "iPhone 15", manualSkuId: "manual", storage: "128GB",
  color: "蓝色", purchasePrice: 3800, sn: "IP001", touchScreen: true };

function api(db, actor = "a", role = "admin") {
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => actor && { id: actor, role, status: "active" } },
  });
  const route = load("@/app/api/purchase-orders/route");
  return async function call(method, input, expected = 200, id) {
    const url = new URL("http://localhost/api/purchase-orders");
    if (id) url.searchParams.set("id", id);
    const body = typeof input === "string" ? input : JSON.stringify(input);
    const response = await route[method](new Request(url, { method, body }));
    const result = await response.json();
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, response.ok);
    if (expected === null) return { ...result, status: response.status };
    assert.equal(response.status, expected, JSON.stringify(result));
    return result.success ? result.data : result.error;
  };
}

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id, username, realName, password, role, status) VALUES
      ('a','experience-qa','管理员','','admin','active'), ('b','buyer-account','采购员','','admin','active'),
      ('inactive','inactive','停用用户','','admin','disabled');
    INSERT INTO suppliers(id,supplierName,status) VALUES ('vendor','甲公司','active'),('disabled','乙公司','inactive');
    INSERT INTO manual_skus(id,productType,brand,model) VALUES ('manual','手机','苹果','iPhone 15');
    INSERT INTO skus(id,productType,brand,model) VALUES ('catalog','笔记本电脑','ThinkPad','X1');
  `);
  const call = api(db);
  return { db, call, detail: id => call("GET", undefined, 200, id) };
}

function draft(operationId, items = [laptop]) {
  return { ...header, status: "draft", operationId, items };
}

function edit(order, operationId, items, action = "draft") {
  return { ...header, id: order.id, expectedRevision: order.revision, action, operationId, items };
}

test("write routes require active admins, valid references and explicit operations", async t => {
  const { db, call } = fixture(t);
  for (const [actor, role, status] of [[null, "admin", 401], ["a", "warehouse_manager", 403], ["a", "viewer", 403], ["inactive", "admin", 403]]) {
    const denied = api(db, actor, role);
    await denied("POST", draft("access"), status);
    await denied("PATCH", { operationId: "edit", action: "draft" }, status);
    await denied("DELETE", { operationId: "remove" }, status, "order");
  }
  await call("POST", "{", 400);
  await call("POST", draft(""), 400);
  await call("PATCH", { operationId: "x", action: "unknown" }, 400);
  await call("PATCH", { operationId: "x", action: "draft", id: "missing" }, 400);
  await call("DELETE", { operationId: "x" }, 400, "missing");
  await call("DELETE", { operationId: "x", expectedRevision: 1 }, 404, "missing");
  db.exec("UPDATE warehouses SET status='inactive' WHERE id='warehouse_main'");
  assert.equal((await call("POST", draft("warehouse"), 400)).details.field, "warehouseId");
  db.exec("UPDATE warehouses SET status='active' WHERE id='warehouse_main'");
  for (const [field, value] of [["purchaseDate", "2026-02-29"], ["supplierId", "disabled"], ["purchasedBy", "inactive"], ["items", []]]) {
    const failed = await call("POST", { ...draft("bad"), status: "completed", [field]: value }, 400);
    assert.equal(failed.details.field, field);
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts").pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM purchase_orders").pluck().get(), 0);
});

test("line validation binds product identity and reports the field on the correct machine", async t => {
  const { db, call, detail } = fixture(t);
  const gpu = { productType: "显卡", brand: "NVIDIA", model: "RTX", sn: "RTX1", gpu: "RTX 4080", purchasePrice: 0 };
  for (const [changes, field] of [
    [{ ...phone, color: "" }, "color"], [{ ...phone, storage: "" }, "storage"], [{ ...gpu, gpu: "" }, "gpu"],
    [{ productType: "平板电脑", ram: "" }, "ram"], [{ productType: "平板电脑", cpu: "" }, "cpu"],
    [{ productType: "平板电脑", storage: "" }, "storage"], [{ skuId: "catalog", model: "X2" }, "skuId"],
    [{ manualSkuId: "manual", skuId: "catalog" }, "manualSkuId"], [{ ...phone, year: 2002 }, "manualSkuId"],
    [{ sn: "__draft_test" }, "sn"], [{ id: 2 }, "id"], [{ itemNumber: 123 }, "itemNumber"],
    [{ purchasePrice: 0 }, "purchasePrice"], [{ purchasePrice: -1 }, "purchasePrice"], [{ touchScreen: "true" }, "touchScreen"],
  ]) {
    const input = draft("invalid", [laptop, { ...laptop, ...changes }]);
    const failure = await call("POST", { ...input, status: "completed" }, 400);
    assert.deepEqual(failure.details, { itemIndex: 1, field });
  }
  const received = await call("POST", { ...draft("gpu", [gpu]), status: "completed", purchasedBy: "当前用户" }, 201);
  assert.equal(received.inventoryIds.length, 1);
  assert.equal((await detail(received.id)).purchasedBy, "a");
  const original = await call("POST", draft("phone", [phone]), 201);
  db.exec("UPDATE manual_skus SET isActive = 0");
  await call("POST", draft("phone-2", [phone]), 400);
  const existing = [{ ...phone, id: original.itemIds[0] }];
  const saved = await call("PATCH", edit(original, "phone-edit", existing));
  const rejected = await call("PATCH", edit(saved, "phone-inbound", existing, "inbound"), 400);
  assert.deepEqual(rejected.details, { itemIndex: 0, field: "manualSkuId" });
  assert.equal((await detail(saved.id)).isInbounded, 0);
});

test("26 machines retain draft identities through conflicts, last-line rollback, successful intake and replay", async t => {
  const { db, call, detail } = fixture(t);
  const sold = await call("POST", { ...draft("sold", [{ ...laptop, sn: "MB14CN0826" }]), status: "completed" }, 201);
  db.prepare("UPDATE inventory SET status='sold' WHERE id=?").run(sold.inventoryIds[0]);
  const other = await call("POST", draft("other", [{ ...phone, sn: "OTHER" }]), 201);
  const items = Array.from({ length: 26 }, (_, index) => ({
    ...laptop, model: index < 20 ? "X1" : "X2", purchasePrice: index < 20 ? 3200 : 3800,
    sn: `SN${index + 1}`, itemNumber: `SC-${index + 1}`,
  }));
  items[25] = { ...phone, sn: "", itemNumber: "" };
  const initial = await call("POST", draft("batch", items), 201);
  assert.equal(initial.revision, 1);
  assert.deepEqual(initial.inventoryIds, []);
  const before = await detail(initial.id);
  assert.equal(before.totalAmount, 86800);
  assert.equal(before.items[25].sn, "");
  assert.equal(before.items[25].itemNumber, "");
  assert.deepEqual(before.items.map(row => row.id), initial.itemIds);
  assert.equal(before.items[0].skuId, "catalog");
  assert.equal(before.items[0].touchScreen, false);
  assert.equal(before.items[25].touchScreen, true);
  const data = edit(initial, "receive", before.items, "inbound");
  assert.deepEqual((await call("PATCH", data, 400)).details, { itemIndex: 25, field: "sn" });
  const bad = structuredClone(before.items);
  bad[18].sn = " sn7 ";
  bad[23].sn = "mb14cn0826";
  bad[25].sn = "other";
  for (const action of ["draft", "inbound"]) {
    const { details } = await call("PATCH", { ...data, items: bad, action }, 409);
    assert.equal(details.kind, "sn_conflicts");
    assert.deepEqual(details.conflicts.map(row => row.itemIndex), [6, 18, 23, 25]);
    const [first, second, inventory, otherDraft] = details.conflicts.map(row => row.reasons[0]);
    assert.equal(first.conflictingItemIndex, 18);
    assert.equal(second.conflictingItemIndex, 6);
    assert.equal(inventory.status, "sold");
    assert.equal(otherDraft.purchaseNo, other.purchaseNo);
  }
  data.items = structuredClone(before.items);
  data.items[25].sn = "SN26";
  data.items[25].purchasePrice = 3600;
  db.exec(`CREATE TRIGGER fail_last_line BEFORE UPDATE ON manual_skus BEGIN SELECT RAISE(ABORT, 'private failure'); END`);
  const failure = await call("PATCH", data, 500);
  assert.equal(failure.code, "DATABASE_ERROR");
  assert.doesNotMatch(failure.message, /private failure/);
  assert.deepEqual(await detail(initial.id), before);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory").pluck().get(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts WHERE operationId='receive'").pluck().get(), 0);
  db.exec("DROP TRIGGER fail_last_line");
  const result = await call("PATCH", data);
  assert.deepEqual(await api(db)("PATCH", data), result);
  assert.equal(result.revision, 2);
  assert.equal(new Set(result.inventoryIds).size, 26);
  assert.deepEqual(result.itemIds, initial.itemIds);
  const complete = await detail(initial.id);
  assert.deepEqual(complete.items.map(row => row.inventoryId), result.inventoryIds);
  assert.equal(complete.totalAmount, 86600);
  assert.equal(complete.totalQuantity, 26);
  assert.equal(complete.purchasedBy, "b");
  assert.equal(complete.isInbounded, 1);
  assert.equal(db.prepare(`SELECT count(*) FROM inventory WHERE purchaseOrderId = ? AND inboundDate = '2026-12-21'
    AND warehouseId = 'warehouse_main' AND status = 'in_stock'`).pluck().get(initial.id), 26);
  assert.equal(db.prepare(`SELECT count(*) FROM inventory_movements WHERE referenceId = ? AND movementType = 'purchase_in'
    AND actorId = 'a' AND toWarehouseId = 'warehouse_main'`).pluck().get(initial.id), 26);
  assert.deepEqual(JSON.parse(db.prepare("SELECT colorOptions FROM manual_skus").pluck().get()), ["蓝色"]);
  assert.deepEqual(db.prepare("SELECT remark,skuRemark FROM inventory WHERE id=?").get(result.inventoryIds[0]),
    { remark: laptop.remark, skuRemark: laptop.skuRemark });
  for (const action of ["draft", "inbound"]) await call("PATCH", edit(result, "again", complete.items, action), 409);
  await call("DELETE", { expectedRevision: 2, operationId: "remove" }, 409, result.id);
});

test("receipt replay survives handler reloads, rejects payload and actor changes, reserves deleted numbers only", async t => {
  const { db, call, detail } = fixture(t);
  const input = draft("new", [{ ...laptop, itemNumber: "SC-01", purchasePrice: "" }]);
  const order = await call("POST", input, 201);
  assert.deepEqual(await api(db)("POST", Object.fromEntries(Object.entries(input).reverse()), 201), order);
  const another = api(db, "b");
  assert.equal((await another("POST", input, 409)).details.kind, "operation_conflict");
  assert.equal((await call("POST", { ...input, remark: "改动" }, 409)).details.kind, "operation_conflict");
  assert.equal((await detail(order.id)).items[0].purchasePrice, 0);
  const deletion = { operationId: "delete", expectedRevision: 1 };
  const deleted = await call("DELETE", deletion, 200, order.id);
  assert.deepEqual(await api(db)("DELETE", deletion, 200, order.id), deleted);
  assert.equal(deleted.revision, 2);
  await call("GET", undefined, 404, order.id);
  await call("PATCH", edit(order, "stale", input.items), 409);
  await call("DELETE", deletion, 409, "other-order");
  const conflict = await call("POST", draft("replacement", [{ ...laptop, itemNumber: " sc-01 " }]), 400);
  assert.deepEqual(conflict.details, { itemIndex: 0, field: "itemNumber" });
  const incoming = { ...draft("replacement"), status: "completed", purchasedBy: "buyer-account" };
  const replacement = await call("POST", incoming, 201);
  assert.deepEqual(await call("POST", incoming, 201), replacement);
  assert.notEqual(order.purchaseNo, replacement.purchaseNo);
  assert.equal((await detail(replacement.id)).purchasedBy, "b");
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts").pluck().get(), 3);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory").pluck().get(), 1);
});

test("retained lines can swap SN and numbers, change order and remove siblings without losing their IDs", async t => {
  const { call, detail } = fixture(t);
  const first = { ...laptop, sn: "one", itemNumber: "1", purchasePrice: 0.1 };
  const second = { ...laptop, sn: "two", itemNumber: "2", purchasePrice: 0.2 };
  const order = await call("POST", draft("swap", [first, second]), 201);
  assert.equal((await detail(order.id)).totalAmount, 0.3);
  const foreign = await call("POST", draft("foreign", [phone]), 201);
  for (const id of [foreign.itemIds[0], "missing", 2]) {
    const error = await call("PATCH", edit(order, "invalid", [{ ...first, id }]), 400);
    assert.deepEqual(error.details, { itemIndex: 0, field: "id" });
  }
  const [left, right] = order.itemIds;
  await call("PATCH", edit(order, "duplicate", [{ ...first, id: left }, { ...second, id: left }]), 400);
  const swapped = await call("PATCH", edit(order, "move", [{ ...first, id: right }, { ...second, id: left }]));
  assert.deepEqual(swapped.itemIds, [right, left]);
  assert.deepEqual((await detail(order.id)).items.map(row => [row.id, row.sn, row.itemNumber]), [[right, "one", "1"], [left, "two", "2"]]);
  await call("PATCH", edit(swapped, "remove-one", [{ ...first, id: right }]));
  assert.deepEqual((await detail(order.id)).items.map(row => row.id), [right]);
  await call("POST", draft("reuse", [second]), 400);
  await call("POST", draft("reuse", [{ ...second, itemNumber: null }]), 201);
});

test("two admins reading one version can commit only one competing save, inbound or delete", async t => {
  const { db, call, detail } = fixture(t);
  const other = api(db, "b");
  for (const [left, right] of [["draft", "draft"], ["draft", "inbound"], ["delete", "inbound"], ["inbound", "delete"]]) {
    const key = `${left}-${right}`;
    const order = await call("POST", draft(key, [{ ...laptop, sn: key }]), 201);
    const { items } = await detail(order.id);
    function compete(client, actor, action) {
      const operationId = `${key}-${actor}`;
      if (action === "delete") return client("DELETE", { operationId, expectedRevision: 1 }, null, order.id);
      return client("PATCH", { ...edit(order, operationId, items, action), remark: actor }, null);
    }
    const attempts = await Promise.all([compete(call, "a", left), compete(other, "b", right)]);
    assert.deepEqual(attempts.map(row => row.status).sort(), [200, 409]);
    assert.equal(attempts.find(row => !row.success).error.details.kind, "revision_conflict");
    const winner = attempts[0].success ? left : right;
    const current = db.prepare("SELECT revision, isInbounded, deleted, remark FROM purchase_orders WHERE id=?").get(order.id);
    assert.equal(current.revision, 2);
    assert.equal(current.isInbounded, Number(winner === "inbound"));
    assert.equal(current.deleted, Number(winner === "delete"));
    if (!current.deleted) assert.equal(current.remark, attempts[0].success ? "a" : "b");
    assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE purchaseOrderId=?").pluck().get(order.id), current.isInbounded);
    await call("DELETE", { operationId: `${key}-obsolete`, expectedRevision: 1 }, 409, order.id);
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts").pluck().get(), 8);
});
