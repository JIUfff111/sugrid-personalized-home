import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { sessionFixture } from "./session-fixture.mjs";

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "sugrid-data-"));
  const state = sessionFixture(t, {}, path.join(dir, "management-qa.db"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  state.db.pragma("journal_mode = WAL");
  const api = (url, ...args) => state.call("data-management/" + url, ...args);
  const preview = body => api("import/preview", "POST", body);
  const approve = async body => ({ ...body, reviewId: (await preview(body)).reviewId, operationId: randomUUID() });
  const commit = (body, code) => api("import", "POST", body, code);
  const main = state.login("main");
  const backups = path.join(dir, "backups", "management-qa");
  return { ...state, api, preview, approve, commit, backups, dir, main };
}

const vendor = { id: "vendor", supplierName: "交接设备", contactPhone: "0123", status: "active" };
const order = { id: "order", supplierId: vendor.id, supplierName: vendor.supplierName, purchaseNo: "CG-01",
  purchaseDate: "2026-12-29", warehouseId: "east", purchasedBy: "main", isInbounded: 1, totalQuantity: 1, totalAmount: 3200 };
const device = { purchaseOrderId: "order", productType: "笔记本电脑", brand: "ThinkPad", model: "X1", cpu: "i5", ram: "16GB",
  storage: "512GB", sn: "T-001", itemNumber: "000026", purchasePrice: 3200 };
const stock = { ...device, id: "inventory-1", purchaseItemId: "line", supplierId: vendor.id, supplierName: vendor.supplierName,
  warehouseId: "east", inboundDate: "2026-12-29" };
const full = { content: { resources: { inventory: [stock], purchase_items: [{ ...device, id: "line" }],
  purchase_orders: [order], suppliers: [vendor] } }, fileName: "入库.json" };

test("the system account alone can use every data resource and no arbitrary table is exposed", async t => {
  const { api, login, selectSession, main } = setup(t);
  const { resources } = await api("resources");
  assert.equal(resources.length, 30);
  for (const resource of resources) {
    const list = await api(`${resource.key}?search=123&pageSize=1&dateFrom=2026-01-01`);
    assert.ok(list.items.length <= 1);
    assert.ok(resource.writable.every(field => resource.fields.includes(field)));
    assert.ok(resource.required.every(field => resource.fields.includes(field)));
  }
  await api("sessions", "GET", undefined, 404);
  await api("constructor", "GET", undefined, 404);
  await api("login_events", "POST", { data: {} }, 409);
  await api("inventory", "POST", { data: {} }, 409);
  for (const who of ["admin", "viewer", null]) {
    if (who) login(who); else selectSession(null);
    for (const [url, method] of [["resources", "GET"], ["users", "GET"], ["conflicts?sn=a", "GET"], ["export", "GET"],
      ["import", "POST"], ["import/preview", "POST"], ["suppliers", "POST"], ["users", "PATCH"], ["purchase_orders?id=one", "DELETE"]]) {
      await api(url, method, method === "GET" ? undefined : {}, who ? 403 : 401);
    }
  }
  selectSession(main);
  assert.equal((await api("users?search=experience-qa")).total, 1);
});

test("resource editing honours field boundaries, revisions, receipts, verified deletion backups and audit", async t => {
  const { api, db, backups } = setup(t);
  const request = { data: vendor, operationId: randomUUID() };
  const added = await api("suppliers", "POST", request, 201);
  assert.deepEqual(await api("suppliers", "POST", request, 201), added);
  await api("suppliers", "POST", { ...request, data: { ...vendor, createdBy: "viewer" }, operationId: randomUUID() }, 400);
  const patch = { id: added.id, expectedRevision: added.revision, data: { remark: "复核" }, operationId: randomUUID() };
  const after = await api("suppliers", "PATCH", patch);
  assert.equal(after.item.remark, "复核");
  await api("suppliers", "PATCH", { ...patch, operationId: randomUUID() }, 409);
  await api("suppliers?id=vendor", "DELETE", { operationId: randomUUID(), expectedRevision: added.revision }, 409);
  const remove = { operationId: randomUUID(), expectedRevision: after.revision };
  const result = await api("suppliers?id=vendor", "DELETE", remove);
  assert.deepEqual(await api("suppliers?id=vendor", "DELETE", remove), result);
  const copy = new Database(path.join(backups, result.backup.fileName), { readonly: true });
  assert.equal(copy.prepare("SELECT deleted FROM suppliers WHERE id='vendor'").pluck().get(), 0);
  assert.equal(copy.pragma("integrity_check", { simple: true }), "ok");
  copy.close();
  assert.equal((await api("suppliers")).total, 0);
  assert.equal((await api("suppliers?includeDeleted=1")).total, 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM data_management_audit").pluck().get(), 3);
  assert.equal(readdirSync(backups).filter(name => name.endsWith(".db")).length, 1);
});

test("a multi-resource file resolves parents, preserves purchase numbers and appears in the inventory and dashboard", async t => {
  const { api, preview, commit, db, call } = setup(t);
  const inspection = await preview(full);
  assert.deepEqual([inspection.inserted, inspection.errors, inspection.canApply], [4, 0, true]);
  assert.equal((await api("inventory")).total, 0);
  const submit = { ...full, operationId: randomUUID(), reviewId: inspection.reviewId };
  const saved = await commit(submit);
  assert.deepEqual(await commit(submit), saved);
  assert.equal(saved.inserted, 4);
  assert.equal((await api("inventory?warehouseId=east&search=000026&dateFrom=2026-12-29&dateTo=2026-12-29")).total, 1);
  assert.equal((await api("inventory?warehouseId=west")).total, 0);
  await api("inventory?dateFrom=2026-12-31&dateTo=2026-12-01", "GET", undefined, 400);
  const sn = await api("conflicts?sn=t-001");
  assert.equal(sn.canUse, false);
  assert.equal(sn.purchases[0].purchaseNo, "CG-01");
  const available = await call("inventory?status=current_stock&sn=000026");
  assert.equal(available.items[0].id, stock.id);
  assert.equal((await call("dashboard")).stats.inStock, 1);
  const detail = await api("purchase_orders?id=order");
  assert.ok(detail.references.some(row => row.label === "库存机器" && row.blocks));
  await api("purchase_orders?id=order", "DELETE", { operationId: randomUUID(), expectedRevision: detail.revision }, 409);
  const linked = await api("suppliers?id=vendor");
  assert.match(linked.deletionBlock, /采购单/);
  const clash = await preview({ resource: "purchase_items", content: [{ ...device, id: "duplicate", sn: "T-002" }] });
  assert.equal(clash.skipped, 1);
  assert.equal(clash.canApply, false);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory").pluck().get(), 1);
});

test("CSV preview preserves quoted lines, skips only insert conflicts and rechecks rows before upsert", async t => {
  const { api, preview, commit, approve, db } = setup(t);
  const payload = { resource: "suppliers", fileName: "供应商.csv", mode: "insert",
    content: '\uFEFFid,supplierName,status,contactPhone,remark\r\nv1,机电,active,00023,"武汉,东湖\n""复核"""\r\nv2,机电,active,123,重复\r\n' };
  const review = await preview(payload);
  assert.deepEqual([review.inserted, review.skipped, review.errors], [1, 1, 0]);
  assert.equal(review.reports[0].conflictDetails[0].index, 1);
  assert.equal((await api("suppliers")).total, 0);
  await commit({ ...payload, operationId: randomUUID(), reviewId: review.reviewId });
  const item = await api("suppliers?id=v1");
  assert.equal(item.item.contactPhone, "00023");
  assert.equal(item.item.remark, '武汉,东湖\n"复核"');
  const update = { resource: "suppliers", mode: "upsert", content: [{ id: "v1", remark: "已核" }] };
  const stale = await approve(update);
  db.prepare("UPDATE suppliers SET remark='其他人已改' WHERE id='v1'").run();
  await commit(stale, 409);
  assert.equal((await api("suppliers?id=v1")).item.remark, "其他人已改");
  const fresh = await approve(update);
  assert.equal((await commit(fresh)).updated, 1);
  await commit({ ...fresh, content: [{ id: "v1", remark: "重放" }] }, 409);
  assert.equal((await api("suppliers?id=v1")).item.remark, "已核");
});

test("unsafe fields, unresolved references and invalid SKU options identify the source row and roll back the entire file", async t => {
  const { api, preview, commit } = setup(t);
  const source = { content: { resources: {
    suppliers: [vendor, { ...vendor, id: "typo", supplierNmae: "误拼" }, { ...vendor, id: "sensitive", remark: '{"meta":{"tokenHash":"private-value"}}' }],
    users: [{ username: "checker", password: "secret-value", role: "viewer", status: "pending" }],
    manual_skus: [{ productType: "手机", brand: "苹果", model: "手机", colorOptions: [1] }],
    purchase_items: [{ ...device, purchaseOrderId: "missing" }],
  } } };
  const review = await preview(source);
  assert.equal(review.canApply, false);
  assert.equal(review.errors, 5);
  const messages = review.reports.flatMap(r => r.errors).map(e => e.message).join("\n");
  assert.match(messages, /supplierNmae/);
  assert.match(messages, /tokenHash/);
  assert.match(messages, /purchaseOrderId/);
  assert.doesNotMatch(messages, /private-value|secret-value/);
  await commit({ ...source, operationId: randomUUID(), reviewId: review.reviewId }, 400);
  assert.equal((await api("suppliers")).total, 0);
  assert.equal((await api("data_management_audit")).total, 0);
  const repeated = await preview({ resource: "suppliers", content: [vendor, vendor] });
  assert.equal(repeated.errors, 2);
  await api("import/preview", "POST", { resource: "suppliers", content: "id,id\na,b" }, 400);
  await api("import/preview", "POST", { content: { resources: { sessions: [] } } }, 400);
});

test("exports use the full filter, strip nested credentials, preserve audit counts and protect spreadsheet formulas", async t => {
  const { api, db } = setup(t);
  db.exec(`INSERT INTO suppliers(id,supplierName,remark,status) VALUES
    ('s1','甲仓供应','{"list":[{"password":"hidden-secret","remark":"可读"}]}','active'),
    ('s2','乙仓供应','=1+2','active'),('s3','旧库','停用','inactive')`);
  const payload = await api("export?resource=suppliers&search=仓&status=active&pageSize=1");
  const json = await payload.text();
  assert.equal(payload.headers.get("X-Export-SHA256"), createHash("sha256").update(json).digest("hex"));
  assert.equal(JSON.parse(json).dataSummary.records, 2);
  assert.doesNotMatch(json, /hidden-secret|password|旧库/);
  assert.match(json, /可读/);
  const csv = await (await api("export?resource=suppliers&format=csv")).text();
  assert.match(csv, /'=1\+2/);
  const all = await (await api("export?resource=all")).json();
  assert.equal(all.dataSummary.resources, 30);
  assert.equal(all.resources.users.some(row => "password" in row), false);
  assert.equal("sessions" in all.resources, false);
  assert.equal((await api("data_management_audit?search=export")).total, 3);
  await api("export?resource=all&format=csv", "GET", undefined, 400);
});

test("backup failure and an error during the final write leave no business rows or receipts", async t => {
  const { db, dir, approve, commit } = setup(t);
  const body = await approve(full);
  writeFileSync(path.join(dir, "backups"), "blocked");
  await commit(body, 503);
  assert.equal(db.prepare("SELECT COUNT(*) FROM suppliers").pluck().get(), 0);
  rmSync(path.join(dir, "backups"));
  db.exec(`CREATE TRIGGER reject_audit BEFORE INSERT ON data_management_audit BEGIN SELECT RAISE(ABORT,'qa'); END`);
  await commit(body, 500);
  for (const table of ["suppliers", "purchase_orders", "purchase_items", "inventory", "operation_receipts"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0);
  }
  db.exec("DROP TRIGGER reject_audit");
  assert.equal((await commit(body)).inserted, 4);
});

test("account imports protect the system account and warehouse assignments, and revoke affected sessions", async t => {
  const { api, db, preview, approve, commit, login, selectSession, main } = setup(t);
  const locked = await preview({ resource: "users", mode: "upsert", content: [{ id: "main", status: "disabled" }] });
  assert.equal(locked.canApply, false);
  const added = await api("users", "POST", { data: { username: "new-viewer", role: "viewer", status: "active",
    canViewInventory: 0, canEditInventory: 1 }, operationId: randomUUID() }, 201);
  assert.deepEqual([added.item.status, added.item.canViewInventory, added.item.canEditInventory], ["pending", 1, 0]);
  const previous = login("admin");
  selectSession(main);
  const rejected = await preview({ resource: "users", mode: "upsert", content: [{ id: "admin", role: "warehouse_manager" }] });
  assert.equal(rejected.canApply, false);
  const input = { mode: "upsert", content: { resources: { users: [{ id: "admin", role: "warehouse_manager" }],
    user_warehouses: [{ id: "map", userId: "admin", warehouseId: "east" }] } } };
  const apply = await approve(input);
  assert.equal(db.prepare("SELECT role FROM users WHERE id='admin'").pluck().get(), "admin");
  await commit(apply);
  const grant = await api("user_warehouses?id=map");
  await api("user_warehouses?id=map", "DELETE", { operationId: randomUUID(), expectedRevision: grant.revision }, 409);
  selectSession(previous);
  await api("resources", "GET", undefined, 401);
});

test("a change after the backup blocks writes and preserves both the intervening change and a retry", async t => {
  const { db, api, commit, approve } = setup(t);
  const request = await approve({ resource: "suppliers", content: [{ supplierName: "新目录", status: "active" }] });
  const backup = db.backup.bind(db);
  db.backup = async file => {
    const result = await backup(file);
    const other = new Database(db.name, { fileMustExist: true });
    try { other.exec("INSERT INTO suppliers(id,supplierName) VALUES ('late','另一份资料')"); }
    finally { other.close(); }
    return result;
  };
  assert.equal((await commit(request, 409)).details.kind, "stale_backup");
  assert.equal((await api("suppliers")).total, 1);
  assert.equal((await api("data_management_audit")).total, 0);
  db.backup = backup;
  const receipt = await commit(request);
  assert.deepEqual(await commit(request), receipt);
  assert.equal((await api("suppliers")).total, 2);
});

test("inconsistent purchase totals and orphaned or negative rental balances prevent a package from being written", async t => {
  const { db, api, preview, approve, commit } = setup(t);
  const invalid = structuredClone(full);
  invalid.content.resources.purchase_orders[0].totalAmount = 3199.99;
  const report = await preview(invalid);
  assert.equal(report.canApply, false);
  assert.match(report.reports.flatMap(group => group.errors)[0].message, /台数或金额/);
  assert.equal((await api("purchase_orders")).total, 0);
  await commit(await approve(full));
  db.exec(`INSERT INTO rental_orders(id,rentalNo,customerName,customerPhone,customerAddress,rentalStartDate,rentalEndDate,rentalType,createdBy)
    VALUES('lease','ZL-01','体验','0','西区','2026-12-03','2026-12-10','fixed','main');`);
  const entry = { rentalOrderId: "lease", occurredOn: "2026-12-05", actorId: "main", requestData: "{}", amountCents: 100 };
  const payload = { resource: "rental_settlement_entries", content: [{ ...entry, id: "a", operationId: "1", kind: "payment" }] };
  assert.equal((await preview(payload)).canApply, false);
  db.exec(`INSERT INTO rental_records(id,rentalNo,rentalOrderId,inventoryId,sn,brand,model,config,purchasePrice,customerName,customerPhone,
    customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,rentalTotalPrice,deposit,createdBy)
    VALUES('r1','ZL-01-01','lease','inventory-1','T-001','测试品牌','机器','{}',3200,'体验','0','西区','2026-12-03',
      '2026-12-10','fixed',210,1,210,3000,'main')`);
  payload.content.unshift({ ...entry, id: "b", operationId: "2", kind: "reversal", amountCents: 0, reversesEntryId: "a" });
  assert.equal((await commit(await approve(payload))).inserted, 2);
  const refund = { ...entry, id: "c", operationId: "3", kind: "refund" };
  assert.equal((await preview({ ...payload, content: [refund] })).canApply, false);
  assert.equal((await api("rental_settlement_entries")).total, 2);
});

test("data maintenance invalidates every affected working page even while it is hidden", t => {
  const { load } = setup(t);
  const updates = load("@/components/original-home/workspace-updates");
  const paths = ["/api/dashboard", "/api/inventory?status=current_stock", "/api/users", "/api/purchase-orders", "/api/label-templates",
    "/api/suppliers", "/api/warehouses", "/api/manual-skus", "/api/after-sales", "/api/rentals", "/api/sales/records", "/api/workbooks"];
  updates.managedDataChanged();
  for (const path of paths) assert.equal(updates.workspaceRevision(path), 1, path);
});
