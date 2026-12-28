import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const admin = { role: "admin", id: "actor", status: "active", canViewInventory: true, warehouses: [] };
const manager = { ...admin, role: "warehouse_manager" };
const oldFields = ["sn", "supplier", "product", "config", "inboundDate", "purchasePrice"].map((key, order) => ({
  key, order, align: "center", fontSize: 10, visible: key !== "sn", x: 5.25, y: order * 11.5,
}));

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`INSERT INTO users(id,username,password,role,status) VALUES ('actor','experience-qa','','admin','active')`);
  let current;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => current },
  });
  const routes = load("@/app/api/label-templates/route");
  async function call(method, body = {}, status = 200, user = admin) {
    current = user;
    const query = method === "DELETE" || method === "GET";
    const url = "http://localhost/api/label-templates?" + (query ? new URLSearchParams(body) : "");
    const response = await routes[method](new Request(url, { method, body: query ? undefined : JSON.stringify(body) }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(result.success, status < 400);
    return result.data;
  }
  return { db, call };
}

test("read-only defaults, permission checks and actual CODE128 proof for an empty database", async t => {
  const { db, call } = fixture(t);
  db.pragma("query_only = ON");
  const [builtin] = await call("GET");
  assert.deepEqual([builtin.id, builtin.isDefault, builtin.elements[1].contentKey], ["builtin-inventory", true, "sn"]);
  assert.deepEqual(await call("GET", {}, 200, manager), [builtin]);
  await call("GET", {}, 401, null);
  await call("GET", {}, 403, { ...admin, role: "viewer" });
  await call("GET", {}, 403, { ...manager, canViewInventory: false });
  await call("GET", { sample: 1 }, 403, manager);
  const proof = await call("GET", { sample: 1 }, 200, { ...admin, canViewInventory: false });
  assert.equal(proof.id, "");
  assert.equal(proof.values.sn, "TEST-128");
  assert.match(proof.barcodes.sn, /^[01]+$/);
  for (const method of ["POST", "PATCH", "DELETE"]) await call(method, builtin, 403, manager);
  db.pragma("query_only = OFF");
  await call("POST", { ...builtin, templateName: "错误", width: 50, height: 30 }, 400);
  assert.equal(db.prepare("SELECT count(*) FROM label_templates").pluck().get(), 0);
  const saved = await call("PATCH", { ...builtin, templateName: "新版默认" });
  assert.equal(saved.isDefault, true);
  assert.equal(saved.templateName, "新版默认");
  assert.equal(db.prepare("SELECT createdBy FROM label_templates").pluck().get(), "actor");
  await call("PATCH", { ...builtin, templateName: "过时" }, 409);
});

test("create, copy, set default, stale edits and delete retain one usable default", async t => {
  const { db, call } = fixture(t);
  const [initial] = await call("GET");
  const copy = await call("POST", { ...initial, templateName: " 竖版 ", orientation: "portrait", width: 80, height: 50, isDefault: false }, 201);
  assert.notEqual(copy.id, initial.id);
  assert.equal(copy.templateName, "竖版");
  const [saved, second] = await call("GET");
  assert.deepEqual([saved.id, second.id], [initial.id, copy.id]);
  await call("DELETE", { id: saved.id, updatedAt: saved.updatedAt }, 409);
  const chosen = await call("PATCH", { id: copy.id, action: "setDefault", expectedUpdatedAt: copy.updatedAt });
  assert.equal(chosen.isDefault, true);
  await call("PATCH", { ...copy, templateName: "过期副本" }, 409);
  await call("DELETE", { id: saved.id, updatedAt: saved.updatedAt }, 409);
  const [active, old] = await call("GET");
  assert.deepEqual([active.isDefault, old.isDefault], [true, false]);
  await call("PATCH", { ...old, templateName: active.templateName, isDefault: true }, 409);
  await call("POST", { ...active, templateName: active.templateName }, 409);
  await call("DELETE", { id: old.id, updatedAt: old.updatedAt });
  assert.equal(db.prepare("SELECT deleted FROM label_templates WHERE id = ?").pluck().get(old.id), 1);
  await call("PATCH", old, 404);
  assert.deepEqual(await call("GET"), [active]);
});

test("designer proof uses a real authorized machine and hides every inventory value when access is removed", async t => {
  const { db, call } = fixture(t);
  db.exec(`
    INSERT INTO suppliers(id,supplierName,createdBy) VALUES ('vendor','供应商','actor');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('order','CG1','EXT1','vendor','供应商','2026-11-10','actor','actor',1);
    INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
      VALUES ('row','order','笔记本电脑','联想','T14','i7','16GB','1TB','14','EAST-1',2000);
    INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,storage,screen,
      purchasePrice,supplierId,supplierName,status,inboundDate,itemNumber)
      SELECT 'inventory-id',purchaseOrderId,id,'warehouse_main',sn,productType,brand,model,cpu,ram,storage,screen,
        purchasePrice,'vendor','供应商','in_stock','2026-11-10','SC-1' FROM purchase_items WHERE id='row';
  `);
  const sample = await call("GET", { sample: 1 });
  assert.equal(sample.id, "inventory-id");
  assert.equal(sample.values.sn, "EAST-1");
  assert.equal(sample.values.purchasePrice, "¥2,000.00");
  assert.match(sample.barcodes.itemNumber, /^[01]+$/);
  const limited = await call("GET", { sample: 1 }, 200, { ...admin, canViewInventory: false });
  assert.equal(limited.id, "");
  assert.equal(limited.values.purchasePrice, "采购价");
  assert.equal(limited.values.sn, "TEST-128");
});

test("old array order and free layouts survive edits including inactive objects and alternate bindings", async t => {
  const { db, call } = fixture(t);
  const elements = [
    { id: "mark", type: "line", x: 1, y: 10, width: 98, height: 0.25, style: { stroke: "#abc", strokeWidth: 1.25, lineStyle: "dotted" } },
    { id: "code", type: "barcode", x: 7, y: 62, width: 86, height: 35, bindKey: "sn", style: { showText: false, foreground: "#114477" } },
  ];
  const insert = db.prepare(`INSERT INTO label_templates(id, templateName, templateType, width, height, orientation, fields, isDefault, createdBy)
    VALUES (?,?, 'inventory',80,50,'portrait',?,1,'actor')`);
  insert.run("a", "旧版", JSON.stringify(oldFields.toReversed()));
  insert.run("b", "自由", JSON.stringify({ fields: oldFields, elements, layoutMode: "free", fieldGap: 3.5 }));
  const [old, free] = await call("GET");
  assert.deepEqual(old.fields.slice(0, -1), oldFields);
  assert.equal(old.fields.at(-1).visible, false);
  assert.equal(old.fields.at(-1).key, "itemNumber");
  const renamed = await call("PATCH", { id: free.id, updatedAt: free.updatedAt, templateName: "自由版" });
  assert.deepEqual(renamed.elements[0], elements[0]);
  assert.equal(renamed.elements[1].contentKey, "sn");
  assert.deepEqual(renamed.elements[1].style, elements[1].style);
  assert.deepEqual([renamed.width, renamed.height, renamed.orientation, renamed.fieldGap], [80, 50, "portrait", 3.5]);
  const flow = await call("PATCH", { ...renamed, layoutMode: "flow" });
  const restored = await call("PATCH", { ...flow, layoutMode: "free" });
  assert.deepEqual(restored.elements, renamed.elements);
  assert.equal(db.prepare("SELECT SUM(isDefault) FROM label_templates").pluck().get(), 1);
  assert.equal(db.prepare("SELECT fields FROM label_templates WHERE id='a'").pluck().get(), JSON.stringify(oldFields.toReversed()));
  for (const invalid of [
    { layoutMode: "invalid" }, { orientation: "horizontal" }, { fieldGap: 9 }, { templateName: " " },
    { fields: oldFields.map(item => ({ ...item, order: 0 })) }, { elements: [elements[0], elements[0]] },
    { elements: [{ ...elements[1], x: 55 }] }, { elements: [{ ...elements[1], contentKey: "wrong" }] },
    { elements: [{ ...elements[1], style: { fontSize: 200 } }] },
  ]) await call("PATCH", { ...restored, ...invalid }, 400);
  assert.deepEqual((await call("GET"))[1], restored);
});

test("creating the first active template preserves retired names and unfinished spacing cannot break the preview", async t => {
  const { db, call } = fixture(t);
  const [initial] = await call("GET");
  db.prepare(`INSERT INTO label_templates (id,templateName,templateType,width,height,fields,deleted,createdBy)
    VALUES ('retired', ?, 'inventory',60,40,?,1,'actor')`).run(initial.templateName, JSON.stringify(oldFields));
  await call("POST", { ...initial, templateName: "采购标签", isDefault: false }, 201);
  const [current, created] = await call("GET");
  assert.notEqual(current.templateName, initial.templateName);
  assert.equal(current.isDefault, true);
  assert.equal(created.templateName, "采购标签");
  assert.equal(db.prepare("SELECT templateName FROM label_templates WHERE id='retired'").pluck().get(), initial.templateName);
  const { printTemplate } = loadApi()("@/modules/labels/templates");
  assert.equal(printTemplate({ ...created, layoutMode: "flow", fieldGap: Number.NaN }).fieldGap, 1);
});
