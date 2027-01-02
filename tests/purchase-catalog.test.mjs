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
  assert.equal(model.brand, "红米");
  assert.equal(model.year, 2023);
  await call({ ...item, model: "note 12", year: "2023", brand: "红米" }, 409);
});

test("legacy Xiaomi SKUs keep their IDs through Redmi selection, draft resumption and printing", async t => {
  const { db, call, load } = setup(t);
  db.exec(`INSERT INTO skus(id,productType,brand,model,year) VALUES
    ('pad','平板电脑','小米','Redmi Pad',2022), ('mi','平板电脑','小米','小米平板 6',2023);
    INSERT INTO manual_skus(id,productType,brand,model) VALUES ('manual','手机','小米','REDMI 14')`);
  const supplier = await call({ kind: "supplier", name: "采购测试" });
  const { models } = await call();
  assert.equal(models.find(row => row.id === "mi").brand, "小米");
  assert.deepEqual(models.filter(row => row.brand === "红米").map(row => row.id).sort(), ["manual", "pad"]);
  await call({ kind: "manual", productType: "手机", brand: "Redmi", model: "redmi 14" }, 409);
  const { writePurchase } = load("@/modules/purchases/write");
  const { purchaseDetail, purchaseList } = load("@/modules/purchases/read");
  const { readLabels } = load("@/modules/labels/read");
  const items = [
    { skuId: "pad", productType: "平板电脑", brand: "红米", model: "Redmi Pad", year: 2022, cpu: "G99", ram: "6GB", purchasePrice: 800 },
    { manualSkuId: "manual", productType: "手机", brand: "小米", model: "REDMI 14", storage: "128GB", color: "黑色", purchasePrice: 500 },
    { productType: "平板电脑", brand: "小米", model: "Redmi Pad", year: 2022, cpu: "G99", ram: "4GB", purchasePrice: 700 },
  ];
  const payload = { operationId: "save", status: "draft", supplierId: supplier.id,
    warehouseId: "warehouse_main", purchaseDate: "2026-12-19", purchasedBy: "actor", items };
  assert.throws(() => writePurchase("POST", { ...payload, items: [{ ...items[0], brand: "其他" }] }, "actor"), /SKU 与类型/);
  const draft = writePurchase("POST", payload, "actor");
  db.prepare("UPDATE purchase_items SET brand='小米' WHERE purchaseOrderId=?").run(draft.id);
  const saved = purchaseDetail(draft.id);
  assert.deepEqual(saved.items.map(item => item.brand), ["红米", "红米", "红米"]);
  assert.equal(saved.items[2].skuId, "pad");
  assert.equal(purchaseList(new URLSearchParams({ search: "红米" })).total, 1);
  const receipt = writePurchase("PATCH", { ...saved, operationId: "receive", action: "inbound", expectedRevision: saved.revision,
    items: saved.items.map((item, index) => ({ ...item, sn: `TEST-REDMI-${index}` })) }, "actor");
  assert.deepEqual(receipt.itemIds, draft.itemIds);
  const batch = readLabels({ role: "admin", canViewInventory: true }, { ids: receipt.inventoryIds });
  assert.deepEqual(batch.items.map(item => item.values.product), ["Redmi Pad 2022", "REDMI 14", "Redmi Pad 2022"]);
  assert.equal(db.prepare("SELECT brand FROM skus WHERE id='pad'").pluck().get(), "小米");
  assert.equal(db.prepare("SELECT brand FROM manual_skus WHERE id='manual'").pluck().get(), "小米");
  assert.equal(db.prepare("SELECT count(*) FROM inventory WHERE brand='红米'").pluck().get(), 3);
});

test("a bare model inherits Redmi only from its matching historical manual SKU", async t => {
  const { db, call, load } = setup(t);
  const supplier = await call({ kind: "supplier", name: "历史采购" });
  const { writePurchase } = load("@/modules/purchases/write");
  const { purchaseDetail } = load("@/modules/purchases/read");
  const { readLabels } = load("@/modules/labels/read");
  const { readInventory } = load("@/modules/inventory/read");
  const user = { role: "admin", canViewInventory: true };
  db.exec("INSERT INTO manual_skus(id,productType,brand,model,year) VALUES ('old','手机','Redmi','Note 16',2025)");
  const device = { manualSkuId: "old", brand: "红米", productType: "手机", model: "Note 16", year: 2025,
    storage: "128GB", color: "黑色", purchasePrice: 500, sn: "OLD-REDMI" };
  const draft = writePurchase("POST", { operationId: "save", status: "draft", supplierId: supplier.id,
    warehouseId: "warehouse_main", purchaseDate: "2026-12-19", purchasedBy: "actor", items: [device] }, "actor");
  db.prepare("UPDATE purchase_items SET brand='小米' WHERE id=?").run(draft.itemIds[0]);
  const saved = purchaseDetail(draft.id);
  assert.equal(saved.items[0].brand, "红米");
  const receipt = writePurchase("PATCH", { ...saved, items: [{ ...saved.items[0], brand: "小米" }],
    operationId: "receive", action: "inbound", expectedRevision: saved.revision }, "actor");
  const id = receipt.inventoryIds[0];
  assert.equal(db.prepare("SELECT brand FROM inventory WHERE id=?").pluck().get(id), "红米");
  db.prepare("UPDATE inventory SET brand='小米' WHERE id=?").run(id);
  const label = () => readLabels(user, { ids: [id] }).items[0].values.product;
  assert.equal(label(), "红米 Note 16 2025");
  assert.equal(readInventory(user, new URLSearchParams({ brand: "红米" })).total, 1);
  db.prepare("UPDATE inventory SET model='G' WHERE id=?").run(id);
  assert.equal(label(), "小米 G 2025");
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
