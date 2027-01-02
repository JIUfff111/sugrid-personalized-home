import test from "node:test";
import assert from "node:assert/strict";
import { fixture, apply } from "./inventory-actions-fixture.mjs";
import { columnDefinitions } from "../src/modules/inventory/columns.ts";

const filtered = { action: "preview", mode: "filtered", columns: ["sn", "brand", "purchasePrice"], query: "status=all" };
const download = { ...filtered, action: "download" };

test("legacy and new Redmi devices share one brand before filtering, pagination, analysis and export", async t => {
  const { db, request } = fixture(t);
  db.exec(`UPDATE inventory SET brand='小米', model='Redmi G Pro' WHERE id='a';
    UPDATE inventory SET brand='小米', model='小米笔记本 Pro 15' WHERE id='b';
    UPDATE inventory SET brand='Redmi', model='Note 12' WHERE id='c';
    UPDATE inventory SET brand='小米', model='G' WHERE id='sold';
    UPDATE inventory SET brand='其他', model='RedmiBook 14' WHERE id='closed'`);
  const list = await request("inventory?status=all&brand=红米&pageSize=1");
  assert.equal(list.total, 2);
  assert.equal(list.matchedCost, 6400);
  assert.equal(list.items[0].brand, "红米");
  assert.deepEqual(list.filters.models.filter(row => row.brand === "红米").map(row => row.model).sort(), ["Note 12", "Redmi G Pro"]);
  assert.deepEqual((await request("inventory?status=all&brand=小米")).items.map(item => item.id).sort(), ["b", "sold"]);
  assert.deepEqual((await request("inventory?brand=Redmi&warehouseId=east")).items.map(item => item.id), ["a"]);
  assert.equal((await request("inventory?configSearch=红米")).total, 2);
  const analysis = await request("inventory/analysis?status=all&dimension=品牌");
  assert.equal(analysis.groups.find(group => group.label === "红米").count, 2);
  assert.equal(analysis.groups.find(group => group.label === "小米").count, 2);
  const csv = await request("inventory/export", "POST", { ...download, columns: ["brand", "machine"], query: "brand=红米" });
  assert.match(csv, /"红米","Redmi G Pro"/);
  assert.doesNotMatch(csv, /小米/);
  const edit = await request("inventory/edit?inventoryId=a");
  assert.equal(edit.fields.brand, "红米");
  assert.ok(edit.brands.includes("红米") && edit.brands.includes("小米"));
  await request("inventory/edit", "POST", { inventoryId: "a", expectedSn: "SN-a", expectedRevision: edit.revision,
    operationId: "note", fields: { remark: "核对完成" } });
  assert.equal(db.prepare("SELECT brand FROM inventory WHERE id='a'").pluck().get(), "小米");
});

test("analysis, movement history and CSV enforce permissions and scope even on a direct request", async t => {
  const { request } = fixture(t);
  for (const [role, code] of [[null,401],["blind",403],["viewer",403]]) {
    await request("inventory/analysis", "GET", undefined, code, role);
    await request("inventory/movements", "GET", undefined, code, role);
    await request("inventory/export", "POST", filtered, code, role);
    await request("inventory/export", "POST", download, code, role);
  }
  for (const name of ["analysis", "movements"]) {
    await request(`inventory/${name}?warehouseId=west`, "GET", undefined, 403, "manager");
    await request(`inventory/${name}?warehouseId=closed`, "GET", undefined, 403);
  }
  await request("inventory/export", "POST", { ...filtered, query: "warehouseId=warehouse_main" }, 403, "manager");
  await request("inventory/analysis?inboundFrom=2026-02-29", "GET", undefined, 400);
  await request("inventory/movements?dateFrom=2026-05-01&dateTo=2026-04-30", "GET", undefined, 400);
  await request("inventory/movements?inventoryId=a&format=csv", "GET", undefined, 403, "viewer");
});

test("analysis shares all list filters, rounds each machine, distinguishes custody, and exports just the drill", async t => {
  const { request, db, preview, status } = fixture(t);
  db.exec(`UPDATE inventory SET purchasePrice=123.455 WHERE id='a';
    UPDATE inventory SET purchasePrice=100.104 WHERE id='b';
    UPDATE inventory SET inboundDate='2018-12-10' WHERE id='a';
    UPDATE inventory SET inboundDate='2099-12-10' WHERE id='reserved';`);
  await status(apply(await preview(["a"]), "at-home"));
  await status(apply(await preview(["b"]), "at-partner", { locationType:"external", location:"测试室", responsiblePerson:"验收" }));
  const query = "status=all&sn=SC-a&sn=sn-b&sn=SN-reserved&customStatusId=loan&customStatusId=other&configSearch=联想+供应商&warehouseId=east&pageSize=1&page=99";
  const list = await request(`inventory?${query}`);
  const report = await request(`inventory/analysis?${query}&dimension=去向&metric=按成本`);
  assert.deepEqual(report.summary, { count: 2, cost: list.matchedCost, average: Math.round(list.matchedCost*50)/100 });
  assert.equal(report.details.page, 2);
  assert.equal(report.details.items.length, 1);
  assert.deepEqual(report.groups.map(row => [row.label,row.count]), [["在库",1],["外部保管",1]]);
  const stock = await request(`inventory/analysis?${query.replace("status=all","status=current_stock")}`);
  assert.deepEqual(stock.details.items.map(row=>row.id), ["a"]);
  assert.equal(stock.alerts.find(row=>row.label.includes("90")).count, 1);
  const scoped = query + "&dimension=去向&group=" + encodeURIComponent(report.groups[1].key);
  const group = await request(`inventory/analysis?${scoped}`);
  assert.equal(group.summary.count, 2);
  assert.equal(group.details.items[0].id,"b");
  const csv = await request("inventory/export", "POST", { ...download, query: scoped });
  assert.match(csv,/SN-b/);
  assert.doesNotMatch(csv,/SN-a/);
  const aged = await request("inventory/analysis?status=all&dimension=连续在仓天数&group=关注-待核实");
  assert.ok(aged.details.items.some(item=>item.id==="reserved"));
  assert.equal(aged.groups.reduce((sum,g)=>sum+g.count,0),4);
  assert.ok(aged.groups.some(g=>g.label==="日期待核实"));
  const other = await request("inventory/analysis?group=group:missing");
  assert.equal(other.details.total,0);
  assert.equal((await request("inventory/analysis?status=all", "GET", undefined, 200, "manager")).summary.count,5);
});

test("cross-page export de-duplicates selected IDs, rechecks access and detects same-count data changes", async t => {
  const { request, db } = fixture(t);
  const send = (values, code = 200, user = "admin") => request("inventory/export", "POST", { ...filtered, ...values }, code, user);
  const selected = { mode: "selected", ids: ["a","a","c","closed","absent"], columns: ["sn","warehouse","machineRemark"] };
  for (const invalid of [{ mode: "unknown" }, { action: "write" }, { columns: [] }, { columns: ["sn","sn"] },
    { columns: ["toString"] }, { query: "sn=a&ids=b" }, { mode: "selected", ids: [] }, { mode: "selected", ids: ["  "] },
    { mode: "selected", ids: Array(5001).fill("a") }]) await send(invalid,400);
  assert.equal((await send(selected)).total,3);
  const check = await send(selected,200,"manager");
  assert.equal(check.total,1);
  db.prepare("UPDATE inventory SET remark=? WHERE id='a'").run('  =1+2,"验收"');
  await send({ ...selected, action: "download", expectedRevision: check.revision },409,"manager");
  const refresh = await send(selected,200,"manager");
  const csv = await send({ ...selected, action: "download", expectedRevision: refresh.revision },200,"manager");
  assert.equal(csv.split("\r\n").length,2);
  assert.match(csv,/^"SN \/ IMEI","归属仓","机器备注"/);
  assert.ok(csv.includes(`"'  =1+2,""验收"""`));
  assert.doesNotMatch(csv,/SN-c|SN-closed/);
  const all = await send({ action: "download", columns: Object.keys(columnDefinitions) });
  assert.equal(all.split("\r\n")[0].split(",").length,29);
  assert.ok(all.includes("换货预留 SH-0321"));
  assert.equal(all.split("\r\n").length,8);
});

test("large reports cross the timing batch and return the last page without truncating exports", async t => {
  const { db, request } = fixture(t);
  db.exec(`WITH RECURSIVE n(v) AS (SELECT 1 UNION ALL SELECT v+1 FROM n WHERE v < 506)
    INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
    SELECT 'bulk-'||v,'po','笔记本电脑','量测','X2','i5','8GB','256GB','14','bulk-sn-'||v,12.34 FROM n;
    INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,storage,screen,
      purchasePrice,supplierId,supplierName,status,inboundDate)
      SELECT id,'po',id,'east',sn,productType,brand,model,cpu,ram,storage,screen,purchasePrice,'vendor','供应商','in_stock','2026-09-04'
      FROM purchase_items WHERE brand='量测'`);
  const query = "brand=量测&pageSize=50&page=999";
  const { summary,details } = await request(`inventory/analysis?${query}`);
  assert.deepEqual(summary, { count:506, cost:6244.04, average:12.34 });
  assert.equal(details.page,11);
  assert.equal(details.items.length,6);
  const csv = await request("inventory/export", "POST", { ...download, query });
  assert.equal(new Set(csv.split("\r\n")).size,507);
});

test("movement report uses Beijing dates, per-event warehouse permissions, business numbers, names and masked single-device history", async t => {
  const { request, db } = fixture(t);
  const insert = db.prepare(`INSERT INTO inventory_movements(id,inventoryId,warehouseId,fromWarehouseId,toWarehouseId,movementType,referenceType,referenceId,actorId,note,snapshot,createdAt)
    VALUES (?,?,?,?,?,'purchase_in','purchase_order','po',?,'内部备注','{"cost":3200}',?)`);
  insert.run("first","a","east",null,"east","admin","2026-10-30 16:00:00");
  insert.run("last","a","east",null,"east","admin","2026-10-31T15:59:59Z");
  insert.run("outside","a","west",null,"west","second","2026-10-31T16:00:00Z");
  insert.run("historical_1","c","west","east","west","admin","2026-10-31 20:00:00");
  const path = "inventory/movements?dateFrom=2026-10-31&dateTo=2026-10-31&search=CG-1&pageSize=1";
  const page = await request(path);
  assert.equal(page.total,3);
  assert.equal(page.machines,2);
  assert.equal(page.items[0].time,"2026-10-31 23:59:59");
  assert.equal(page.items[0].referenceNo,"CG-1");
  const local = await request("inventory/movements?actor=experience&movementType=purchase_in", "GET", undefined,200,"manager");
  assert.equal(local.total,3);
  assert.deepEqual(local.actors.map(row=>row.id),["admin"]);
  assert.equal(local.items.find(row=>row.inventoryId==="c").accessible,0);
  assert.equal((await request("inventory/movements?sn=sc-a&sn=SN-c&warehouseId=east")).total,3);
  const viewer = await request("inventory/movements?inventoryId=a", "GET", undefined,200,"viewer");
  assert.equal(viewer.total,3);
  assert.doesNotMatch(JSON.stringify(viewer),/内部备注|3200|snapshot/);
  const csv = await request(path+"&format=csv&expectedTotal=3");
  assert.equal(csv.split("\r\n").length,4);
  assert.ok(csv.includes("内部备注"));
  assert.ok(csv.includes("CG-1"));
  await request(path+"&format=csv&expectedTotal=2","GET",undefined,409);
});
