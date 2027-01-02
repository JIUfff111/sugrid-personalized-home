import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const supplier = { name: " 星河设备 ", contact: "林明", phone: "13600001234", address: "杭州", remark: "周一\n收货" };
const manual = { productType: "手机", brand: "红米", model: "Note 15 (2025)", storageOptions: ["256 GB", "256gb"], colorOptions: ["蓝色"] };
const version = item => ({ id: item.id, expectedRevision: item.revision });

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec("INSERT INTO users(id,username,password,role,status) VALUES ('admin-test','experience-qa','','admin','active')");
  let user;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => user },
  });
  async function api(path, method = "GET", input, expected = method === "POST" ? 201 : 200, role = "admin") {
    user = role && { id: "admin-test", role, status: "active" };
    const route = load(`@/app/api/${path}/route`);
    const url = new URL(`http://localhost/api/${path}`);
    if (method === "GET") url.search = new URLSearchParams(input).toString();
    const response = await route[method](new Request(url, { method, body: method === "GET" ? undefined : JSON.stringify(input) }));
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, expected < 400);
    return result.success ? result.data : result.error;
  }
  function purchase(supplierId, manualSkuId) {
    db.prepare(`INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,totalAmount,totalQuantity,createdBy)
      VALUES ('order','CG-1','EXT-1',?,'星河设备','2026-12-10','admin-test',800,1,'admin-test')`).run(supplierId);
    if (manualSkuId) db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice,manualSkuId)
      VALUES ('line','order','手机','小米','Note 16','','','256GB','','SN-1',800,?)`).run(manualSkuId);
  }
  return { db, api, purchase };
}

test("both directories require an active administrator for every operation and recheck the actor on write", async t => {
  const { api, db } = fixture(t);
  for (const path of ["suppliers", "manual-skus"]) {
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      await api(path, method, {}, 401, null);
      await api(path, method, {}, 403, "viewer");
      await api(path, method, {}, 403, "warehouse_manager");
    }
    await api(path, "GET", { status: "other" }, 400);
    await api(path, "POST", [], 400);
    await api(path, "PATCH", { id: "missing", expectedRevision: "1" }, 404);
    await api(path, "DELETE", { id: "missing" }, 400);
  }
  const { item } = await api("suppliers", "POST", supplier);
  db.exec("UPDATE users SET status = 'disabled' WHERE id = 'admin-test'");
  await api("manual-skus", "POST", manual, 403);
  await api("suppliers", "DELETE", version(item), 403);
  assert.equal(db.prepare("SELECT deleted FROM suppliers WHERE id = ?").get(item.id).deleted, 0);
});

test("supplier search, edit and availability are consistent with purchasing, including existing orders and deleted names", async t => {
  const { api, db, purchase } = fixture(t);
  const { item } = await api("suppliers", "POST", supplier);
  assert.equal(item.name, "星河设备");
  assert.equal(item.remark, supplier.remark);
  assert.equal(item.status, "active");
  assert.equal(db.prepare("SELECT createdBy FROM suppliers WHERE id = ?").get(item.id).createdBy, "admin-test");
  await api("suppliers", "POST", supplier, 409);
  await api("suppliers", "POST", { name: "供应商 B" });
  const list = await api("suppliers", "GET", { pageSize: 1, page: 99 });
  assert.equal(list.page, list.totalPages);
  assert.equal(list.items.length, 1);
  assert.equal((await api("suppliers", "GET", { search: "000012" })).items[0].id, item.id);
  await api("suppliers", "PATCH", { ...version(item), name: "供应商 b" }, 409);
  const { item: updated } = await api("suppliers", "PATCH", { ...version(item), address: "苏州", status: "inactive" });
  assert.equal(updated.contact, supplier.contact);
  assert.equal(updated.address, "苏州");
  assert.equal((await api("suppliers", "GET", { status: "inactive" })).items[0].id, item.id);
  assert.ok(!(await api("purchase-catalog")).suppliers.some(row => row.id === item.id));
  assert.equal((await api("suppliers", "DELETE", version(item), 409)).code, "VERSION_CONFLICT");
  await api("suppliers", "PATCH", { ...version(updated), status: "active" });
  assert.ok((await api("purchase-catalog")).suppliers.some(row => row.id === item.id));
  purchase(item.id);
  const get = async () => (await api("suppliers", "GET", { id: item.id })).item;
  const linked = await get();
  assert.equal(linked.orderCount, 1);
  assert.equal((await api("suppliers", "DELETE", version(linked), 409)).code, "CANNOT_DELETE_IN_USE");
  db.exec("UPDATE purchase_orders SET deleted = 1 WHERE id = 'order'");
  await api("suppliers", "DELETE", version(await get()));
  await api("suppliers", "GET", { id: item.id }, 404);
  await api("suppliers", "POST", supplier, 409);
});

test("manual models normalize identity, isolate built-ins and keep references while specifications remain editable", async t => {
  const { api, purchase, db } = fixture(t);
  const { item: vendor } = await api("suppliers", "POST", supplier);
  const { item } = await api("manual-skus", "POST", manual);
  assert.equal(item.brand, "红米");
  assert.equal(item.year, 2025);
  assert.deepEqual(item.storageOptions, ["256GB"]);
  await api("manual-skus", "POST", { ...manual, model: "note 15", year: 2025 }, 409);
  await api("manual-skus", "POST", { ...manual, model: "2026" }, 400);
  await api("manual-skus", "PATCH", { ...version(item), cpuOptions: "bad" }, 400);
  const { item: renamed } = await api("manual-skus", "PATCH", { ...version(item), model: "Note 16" });
  assert.equal(renamed.model, "Note 16");
  purchase(vendor.id, item.id);
  const get = async () => (await api("manual-skus", "GET", { id: item.id })).item;
  const linked = await get();
  assert.equal(linked.referenced, true);
  assert.equal((await api("manual-skus", "PATCH", { ...version(linked), model: "Note 17" }, 409)).code, "IDENTITY_LOCKED");
  const { item: revised } = await api("manual-skus", "PATCH", { ...version(linked), colorOptions: ["蓝色", "黑色"] });
  assert.deepEqual(revised.storageOptions, ["256GB"]);
  const manualInPurchase = async () => (await api("purchase-catalog")).models.find(row => row.source === "manual" && row.id === item.id);
  assert.deepEqual((await manualInPurchase()).colorOptions, ["蓝色", "黑色"]);
  db.prepare("UPDATE manual_skus SET storageOptions = ? WHERE id = ?").run('["256GB","512GB"]', item.id);
  assert.equal((await api("manual-skus", "PATCH", { ...version(revised), colorOptions: [] }, 409)).code, "VERSION_CONFLICT");
  db.exec("UPDATE purchase_items SET deleted = 1 WHERE id = 'line'");
  assert.equal((await api("manual-skus", "DELETE", version(await get()))).retainedForHistory, true);
  assert.equal(await manualInPurchase(), undefined);
  const retained = await get();
  assert.equal(retained.status, "inactive");
  await api("manual-skus", "PATCH", { ...version(retained), status: "active" });
  assert.deepEqual((await manualInPurchase()).storageOptions, ["256GB", "512GB"]);
  db.exec("INSERT INTO skus(id,productType,brand,model,year) VALUES ('builtin','笔记本电脑','ThinkPad','X1',2024)");
  const builtin = (await api("purchase-catalog")).models.find(row => row.source === "builtin");
  const { item: copy } = await api("manual-skus", "POST", builtin);
  assert.notEqual(copy.id, builtin.id);
  assert.equal((await api("manual-skus", "DELETE", version(copy))).retainedForHistory, false);
  await api("manual-skus", "GET", { id: copy.id }, 404);
  assert.deepEqual((await api("purchase-catalog")).models.find(row => row.id === builtin.id), builtin);
});

test("inventory-only references protect legacy identities when a model is edited or deactivated", async t => {
  const { api, db, purchase } = fixture(t);
  const vendor = (await api("suppliers", "POST", supplier)).item;
  const model = (await api("manual-skus", "POST", manual)).item;
  purchase(vendor.id, model.id);
  db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,
    storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate,manualSkuId)
    SELECT 'device',purchaseOrderId,id,'warehouse_main',sn,productType,'Redmi',model,cpu,ram,
      storage,screen,purchasePrice,?,'星河设备','in_stock','2026-12-10',manualSkuId FROM purchase_items WHERE id = 'line'`).run(vendor.id);
  db.exec("UPDATE purchase_items SET manualSkuId = NULL WHERE id = 'line'");
  db.prepare("UPDATE manual_skus SET brand = 'Redmi', model = 'Note 16' WHERE id = ?").run(model.id);
  const get = async () => (await api("manual-skus", "GET", { id: model.id })).item;
  const original = await get();
  assert.equal(original.referenced, true);
  await api("manual-skus", "PATCH", { ...version(original), year: 2026 }, 409);
  const { item } = await api("manual-skus", "PATCH", { ...version(original), year: "2025", colorOptions: ["白色"] });
  assert.equal(item.brand, "Redmi");
  assert.equal((await api("manual-skus", "DELETE", version(item))).retainedForHistory, true);
  const { item: active } = await api("manual-skus", "PATCH", { ...version(await get()), status: "active" });
  assert.equal(active.brand, "Redmi");
  assert.deepEqual(active.colorOptions, ["白色"]);
});
