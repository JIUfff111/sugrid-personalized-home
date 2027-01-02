import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";
import { fixture as inventoryFixture } from "./inventory-actions-fixture.mjs";

const admin = { role: "admin", id: "operator", status: "active", canViewInventory: true, warehouses: [] };
const manager = { ...admin, role: "warehouse_manager", warehouses: [{ id: "east", status: "active" }] };
const legacy = ["sn", "config", "product", "purchasePrice", "supplier", "inboundDate"].map((key, order) => ({
  key, visible: true, order, fontSize: 10, align: "left",
}));

function fixture(t, templates = []) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role,status) VALUES ('operator','experience-qa','','admin','active');
    INSERT INTO warehouses(id,code,name,warehouseName,status,createdBy) VALUES ('east','E','东仓','东仓','active','operator');
    INSERT INTO suppliers(id,supplierName,createdBy) VALUES ('supplier','供应商','operator');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('order','CG','EXT','supplier','供应商','2026-10-01','operator','operator',1);
  `);
  const item = db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,year,cpu,ram,storage,screen,sn,purchasePrice)
    VALUES (?,'order','笔记本电脑','ThinkPad','X1',2026,'i7','16GB','512GB','14',?,3200.5)`);
  const device = db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,year,cpu,
    ram,storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate,itemNumber,deleted)
    SELECT id,purchaseOrderId,id,?,sn,productType,brand,model,year,cpu,ram,storage,screen,purchasePrice,'supplier','供应商',
      'in_stock','2026-10-01',?,? FROM purchase_items WHERE id=?`);
  for (const [id, sn, warehouse, code, deleted] of [
    ["main-1", "A-1", "warehouse_main", "SC-01", 0], ["east-2", "B-2", "east", null, 0],
    ["bad", "不支持", "east", null, 0], ["removed", "OLD", "east", null, 1],
  ]) {
    item.run(id, sn);
    device.run(warehouse, code, deleted, id);
  }
  for (let i = 1; i <= 26; i++) {
    item.run(`batch-${i}`, `SN${i}`);
    device.run("warehouse_main", null, 0, `batch-${i}`);
  }
  const insert = db.prepare(`INSERT INTO label_templates(id,templateName,templateType,width,height,orientation,fields,
    isDefault,deleted,createdBy,createdAt) VALUES (?,?,'inventory',?,?,?,?,?,?,'operator',?)`);
  for (const [i, row] of templates.entries()) {
    insert.run(row.id, row.id, row.width ?? 60, row.height ?? 40, row.orientation ?? "landscape",
      JSON.stringify(row.fields ?? legacy), row.isDefault ?? 0, row.deleted ?? 0, `2026-11-0${i + 1}`);
  }
  db.pragma("query_only = ON");
  let current;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => current },
  });
  const { POST } = load("@/app/api/inventory/labels/route");
  return async function read(body, status = 200, user = admin) {
    current = user;
    const response = await POST(new Request("http://localhost/api/inventory/labels", { method: "POST", body: JSON.stringify(body) }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, status === 200);
    if (status !== 200) assert.equal(result.data, undefined);
    return result.success ? result.data : result.error;
  };
}

test("labels reauthorize the whole batch without partial results for missing or inaccessible machines", async t => {
  const read = fixture(t);
  const selection = { ids: ["east-2", "main-1"] };
  await read(selection, 401, null);
  for (const user of [{ ...admin, role: "viewer" }, { ...admin, canViewInventory: false }, { ...manager, canViewInventory: false }]) {
    await read(selection, 403, user);
  }
  await read(selection, 404, manager);
  assert.equal((await read({ ids: ["east-2"] }, 200, manager)).items.length, 1);
  await read({ ids: ["main-1", "removed"] }, 404);
  await read({ ids: ["main-1", "SC-01"] }, 404);
  await read({ ids: ["main-1", null] }, 400);
  await read({ ids: [] }, 400);
  await read({ ids: ["main-1", "bad"] }, 422);
  const ids = Array.from({ length: 26 }, (_, i) => `batch-${i + 1}`);
  assert.deepEqual((await read({ ids })).items.map(item => item.id), ids);
  await read({ ids: [...ids.slice(0, 25), "missing"] }, 404);
});

test("an empty database provides a read-only 60×40 SN template with real CODE128 bars and stable device order", async t => {
  const read = fixture(t);
  const { template, items } = await read({ ids: ["east-2", "main-1", "east-2"] });
  assert.deepEqual([template.width, template.height], [60, 40]);
  assert.deepEqual(items.map(item => item.id), ["east-2", "main-1"]);
  assert.equal(items[1].values.product, "ThinkPad X1 2026");
  assert.equal(items[1].values.inboundDate, "2026/10/01");
  assert.equal(items[1].values.purchasePrice, undefined);
  assert.equal(items[1].values.supplier, undefined);
  assert.equal(items[1].values.sn, "A-1");
  assert.match(items[1].barcodes.sn, /^[01]{68}$/);
  assert.notEqual(items[0].barcodes.sn, items[1].barcodes.sn);
  const { barPath, labelText } = loadApi()("@/modules/labels/layout");
  assert.match(barPath(items[1].barcodes.sn), /^M10 0/);
  const text = labelText(items[1], template, (value, size) => value.length * size);
  assert.equal(text[1].lines.join(""), items[1].values.config);
  await read({ ids: ["main-1"], templateId: "deleted-template" }, 404);
});

test("mixed labels distinguish Redmi models without changing SN, barcodes, model spelling or years", async t => {
  const { db, request } = inventoryFixture(t);
  const rows = [
    ["a", "小米", "Redmi Book Pro 14", 2024, "Redmi Book Pro 14 2024"],
    ["b", "小米", "RedmiBook 14 锐龙版", 2021, "RedmiBook 14 锐龙版 2021"],
    ["c", "小米", " REDMI 14 ", null, "REDMI 14"],
    ["closed", "Xiaomi", "小米 红米 K70", null, "红米 K70"],
    ["sold", "红米", "Note 12", 2023, "红米 Note 12 2023"],
    ["service", "小米", "小米笔记本 Pro 15 2021款", 2021, "小米笔记本 Pro 15 2021款"],
  ];
  const ids = rows.map(([id]) => id);
  const print = () => request("inventory/labels", "POST", { ids });
  const original = await print();
  const update = db.prepare("UPDATE inventory SET brand=?,model=?,year=? WHERE id=?");
  for (const [id, brand, model, year] of rows) update.run(brand, model, year, id);
  const { items } = await print();
  assert.deepEqual(items.map(item => item.values.product), rows.map(row => row[4]));
  assert.deepEqual(items.map(item => item.values.sn), original.items.map(item => item.values.sn));
  assert.deepEqual(items.map(item => item.barcodes), original.items.map(item => item.barcodes));
  assert.deepEqual((await print()).items, items);
});

test("old six-field layouts, duplicated defaults, alternate bindings and optional numbers remain usable", async t => {
  const fields = {
    layoutMode: "free", fields: legacy.map(field => ({ ...field, visible: field.key === "product" })),
    elements: [{ type: "barcode", bindKey: "itemNumber", x: 10, y: 50, width: 80, height: 30 }],
  };
  const read = fixture(t, [
    { id: "deleted", isDefault: 1, deleted: 1 },
    { id: "first", isDefault: 1, width: 80, height: 50, orientation: "portrait", fields: [...legacy].reverse() },
    { id: "second", isDefault: 1, fields },
    { id: "invalid", width: 50, height: 30 },
  ]);
  const old = await read({ ids: ["east-2"] }, 200, manager);
  assert.deepEqual([old.template.width, old.template.height], [50, 80]);
  assert.equal(old.template.free, false);
  assert.equal(old.template.fields[0].key, "sn");
  assert.equal(old.template.fields[6].key, "itemNumber");
  assert.equal(old.template.fields[6].visible, false);
  assert.equal(old.items[0].values.purchasePrice, "¥3,200.50");
  assert.deepEqual(old.options.map(option => [option.name, option.isDefault]), [["first", true], ["second", false]]);
  const alternate = await read({ ids: ["east-2", "main-1"], templateId: "second" });
  assert.equal(alternate.items[0].barcodes.itemNumber, undefined);
  assert.equal(alternate.items[1].values.itemNumber, "SC-01");
  assert.ok(alternate.items[1].barcodes.itemNumber);
  assert.equal(alternate.items[1].values.purchasePrice, undefined);
  await read({ ids: ["east-2"], templateId: "invalid" }, 404);
  await read({ ids: ["east-2"], templateId: "deleted" }, 404);
});

test("missing default chooses the first usable template, invalid templates alone block printing", async t => {
  const read = fixture(t, [{ id: "zero", fields: [] }, { id: "one" }, { id: "two" }]);
  assert.equal((await read({ ids: ["main-1"] })).template.id, "one");
  const broken = fixture(t, [{ id: "invalid", fields: {} }]);
  await broken({ ids: ["main-1"] }, 422);
});
