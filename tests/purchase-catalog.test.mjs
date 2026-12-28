import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

function setup(t) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role,status) VALUES
      ('actor','experience-qa','unused','admin','active'), ('disabled','off','unused','admin','disabled');
    INSERT INTO suppliers(id,supplierName,status,deleted) VALUES ('deleted','历史供应商','active',1),('paused','停用','inactive',0);
    INSERT INTO skus(id,productType,brand,model,ramOptions,storageOptions) VALUES
      ('laptop','游戏本','测试','苹果测试机','["16GB","32GB"]','invalid');
    INSERT INTO manual_skus(id,productType,brand,model,isActive) VALUES ('off','手机','测试','停用',0);
  `);
  let user;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "session" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => user },
  });
  const catalog = load("@/app/api/purchase-catalog/route");
  async function call(body, status = body ? 201 : 200, role = "admin") {
    user = role && { id: "actor", status: "active", role, canViewInventory: true, warehouses: [] };
    const response = body === undefined ? await catalog.GET() : await catalog.POST(new Request("http://localhost/api/purchase-catalog", {
      method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return result.data;
  }
  return { db, load, call };
}

test("purchase dictionaries only expose available records to admins and allow starting with no suppliers", async t => {
  const { call } = setup(t);
  for (const role of [null, "viewer", "warehouse_manager"]) {
    await call(undefined, role ? 403 : 401, role);
    await call({ kind: "supplier", name: "不应写入" }, role ? 403 : 401, role);
  }
  const data = await call();
  assert.deepEqual(data.suppliers, []);
  assert.deepEqual(data.buyers, [{ id: "actor", name: "experience-qa", username: "experience-qa" }]);
  assert.equal(data.warehouses[0].isDefault, true);
  assert.equal(data.models.length, 1);
  assert.equal(data.models[0].productType, "笔记本电脑");
  assert.deepEqual(data.models[0].ramOptions, ["16GB", "32GB"]);
  assert.deepEqual(data.models[0].storageOptions, []);
  for (const name of ["历史供应商", "停用"]) await call({ kind: "supplier", name }, 409);
  const item = { kind: "manual", productType: "手机", brand: "Redmi", model: "Note 12 （2023款）" };
  for (const fields of [{ model: "2021" }, { year: [] }, { year: 2101 }, { brand: "" }, { colorOptions: [false] }]) {
    await call({ ...item, ...fields }, 400);
  }
  const model = await call(item);
  assert.equal(model.model, "Note 12");
  assert.equal(model.brand, "小米");
  assert.equal(model.year, 2023);
  await call({ ...item, model: "note 12", year: "2023", brand: "红米" }, 409);
});

test("new supplier and SKU flow through draft, dashboard, receipt, inventory movement and label using internal IDs", async t => {
  const { call, load, db } = setup(t);
  const supplier = await call({ kind: "supplier", name: " 数码供应商 " });
  const model = await call({ kind: "manual", productType: "手机", brand: "测试", model: "手工机型" });
  const catalog = await call();
  assert.deepEqual(catalog.suppliers, [supplier]);
  assert.equal(catalog.models.find(row => row.source === "manual").id, model.id);
  const { writePurchase } = load("@/modules/purchases/write");
  const { purchaseDetail } = load("@/modules/purchases/read");
  const { dashboard } = load("@/modules/dashboard/overview");
  const actor = { role: "admin", id: "actor", canViewInventory: true };
  const totals = () => dashboard(actor, new URLSearchParams()).stats;
  const device = { productType: model.productType, brand: model.brand, model: model.model, manualSkuId: model.id,
    color: "白色", storage: "256 GB", purchasePrice: 3000.5 };
  const draft = writePurchase("POST", { operationId: "draft", status: "draft", supplierId: supplier.id,
    warehouseId: catalog.warehouses[0].id, purchaseDate: "2026-12-19", purchasedBy: "actor", items: [device] }, "actor");
  assert.equal(totals().pendingOrderCount, 1);
  assert.equal(totals().inStock, 0);
  const order = purchaseDetail(draft.id);
  assert.equal(order.items[0].sn, "");
  const payload = { ...order, items: [{ ...order.items[0], sn: "QA-SERIAL" }], operationId: "receive",
    action: "inbound", expectedRevision: order.revision };
  const receipt = writePurchase("PATCH", payload, "actor");
  assert.deepEqual(writePurchase("PATCH", payload, "actor"), receipt);
  assert.equal(totals().pendingOrderCount, 0);
  assert.equal(totals().inStock, 1);
  assert.equal(totals().inStockCost, 3000.5);
  assert.deepEqual((await call()).models.find(row => row.id === model.id).storageOptions, ["256GB"]);
  const id = receipt.inventoryIds[0];
  assert.equal(purchaseDetail(draft.id).items[0].inventoryId, id);
  assert.deepEqual(db.prepare("SELECT inventoryId,referenceId,movementType FROM inventory_movements").all(),
    [{ inventoryId: id, referenceId: draft.id, movementType: "purchase_in" }]);
  const labels = load("@/app/api/inventory/labels/route");
  const result = await labels.POST(new Request("http://localhost/api/inventory/labels", { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: receipt.inventoryIds }) }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).data.items[0].values.sn, "QA-SERIAL");
});
