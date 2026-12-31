import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const admin = { id: "operator", status: "active", role: "admin", canViewInventory: true, warehouses: [] };
const manager = { ...admin, role: "warehouse_manager", warehouses: [{ id: "east", status: "active" }] };
const viewer = { ...admin, role: "viewer" };

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users (id, username, password, role, status) VALUES ('operator', 'experience-qa', '', 'admin', 'active');
    INSERT INTO warehouses (id, code, name, warehouseName, status, createdBy) VALUES
      ('east','E','东仓','东仓','active','operator'), ('closed','C','已停用','已停用','inactive','operator');
    INSERT INTO suppliers (id, supplierName, createdBy) VALUES ('s', '测试供应商', 'operator');
    INSERT INTO purchase_orders (id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('po','CG-T1','PO-1','s','测试供应商','2026-12-12','operator','operator',1);
  `);
  function machine(id, price, status = "in_stock", warehouse = "warehouse_main", code = null) {
    db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
      VALUES (?, 'po','笔记本电脑','联想','ThinkPad X1','i5','16GB','512GB','14',?,?)`).run(id, `SN${id}`, price);
    db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,itemNumber,productType,brand,model,cpu,ram,
      storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate,touchScreen,skuRemark)
      SELECT id,purchaseOrderId,id,?,sn,?,productType,brand,model,cpu,ram,storage,screen,purchasePrice,'s','测试供应商',?,
        '2026-12-12',0,'A_1 100%' FROM purchase_items WHERE id=?`).run(warehouse, code, status, id);
  }
  let identity;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "fixture" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => identity },
  });
  const { GET } = load("@/app/api/inventory/route");
  async function get(query = "", user = admin, expected = 200) {
    identity = user;
    const response = await GET(new Request(`http://localhost/api/inventory?${query}`));
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(body.success, expected === 200);
    return body.data || body.error;
  }
  return { db, machine, load, get };
}

test("inventory checks scope on every read, including metadata, IDs, detail and amount visibility", async t => {
  const { machine, get } = fixture(t);
  machine("a", 5100.01, "in_stock", "warehouse_main", "SC-1");
  machine("b", 100.02, "in_stock", "east");
  machine("c", 99.99, "in_stock", "closed");
  await get("", null, 401);
  await get("", { ...admin, canViewInventory: false }, 403);
  await get("warehouseId=warehouse_main", manager, 403);
  await get("warehouseId=closed", admin, 403);
  assert.equal((await get("inventoryId=a", manager)).total, 0);
  assert.equal((await get("inventoryId=SC-1")).total, 0);
  const device = (await get("inventoryId=a")).items[0];
  assert.equal(device.purchaseOrderId, "po");
  assert.equal(device.inbound.purchaseNo, "CG-T1");
  const scoped = await get("ids=a&ids=b&ids=b", manager);
  assert.equal(scoped.total, 1);
  assert.equal(scoped.items[0].code, "");
  assert.equal(scoped.items[0].id, "b");
  assert.ok(!("purchaseOrderId" in scoped.items[0]));
  assert.equal(scoped.filters.models.length, 1);
  assert.deepEqual(scoped.warehouseStock, [{ warehouseId: "east", count: 1 }]);
  assert.equal((await get("", { ...manager, warehouses: [] })).stats.places.all, 0);
  const visible = await get("order=cost-asc", viewer);
  assert.equal(visible.canViewAmount, true);
  assert.ok(visible.items.every(row => !("purchaseOrderId" in row)));
  assert.equal(visible.total, 3);
  assert.deepEqual(visible.items.map(row => row.cost), [99.99, 100.02, 5100.01]);
  assert.equal(visible.matchedCost, 5300.02);
  assert.equal(visible.stats.inStockCost, 5300.02);
  const descending = await get("order=cost-desc&pageSize=1", viewer);
  assert.equal(descending.items[0].id, "a");
  assert.equal(descending.matchedCost, 5300.02);
  const detail = await get("inventoryId=b", viewer);
  assert.equal(detail.items[0].cost, 100.02);
  assert.equal(detail.matchedCost, 100.02);
  assert.equal(detail.stats.inStockCost, 5300.02);
  machine("zero", 0);
  assert.equal((await get("inventoryId=zero", viewer)).items[0].cost, 0);
  assert.equal((await get("warehouseId=east&search=missing", viewer)).matchedCost, 0);
  await get("", { ...viewer, canViewInventory: false }, 403);
  assert.equal((await get("order=cost-asc")).items[0].id, "zero");
});

test("serial aliases, machine search, configuration terms, filters, stable warehouse totals and paging", async t => {
  const { machine, get } = fixture(t);
  machine("a", 1200.01, "in_stock", "warehouse_main", "SC-1");
  machine("b", 349.49);
  machine("c", 999.99, "in_stock", "east");
  machine("d", 1, "sold");
  const page = await get("warehouseId=warehouse_main&order=cost-asc&page=99&pageSize=1");
  assert.equal(page.page, 2);
  assert.equal(page.total, 2);
  assert.equal(page.totalPages, 2);
  assert.equal(page.items[0].id, "a");
  assert.equal(page.matchedCost, 1549.5);
  assert.equal(page.stats.places.all, 3);
  assert.equal(page.allWarehouseStock, 3);
  assert.equal(page.filters.models.length, 2);
  const exact = await get("sn=sna&sn=SC-1&search=nope&configSearch=X1+16gb+CG-T1&touchScreen=0&inboundFrom=2026-12-12&inboundTo=2026-12-12");
  assert.equal(exact.total, 1);
  assert.equal(exact.items[0].sn, "SNa");
  assert.equal(exact.items[0].code, "SC-1");
  assert.equal(exact.stats.inStockCost, 2549.49);
  assert.equal((await get("search=SC-&searchMode=machine")).total, 1);
  assert.equal((await get("search=ThinkPad&searchMode=machine")).total, 0);
  assert.equal((await get("search=ThinkPad&status=all")).total, 4);
  assert.equal((await get("configSearch=联想+X1+不存在")).total, 0);
  assert.equal((await get("brand=联")).total, 0);
  assert.equal((await get("remarks=_1")).total, 3);
  assert.equal((await get("snContains=%25")).total, 0);
  for (const query of ["ids=", "status=unknown", "touchScreen=2", "inboundFrom=2026-02-29",
    "inboundFrom=2026-12-02&inboundTo=2026-12-01", "sn=SN1&".repeat(101)]) await get(query, admin, 400);
});

test("physical placement reconciles with dashboard, distinguishes locks and intersects custom definitions", async t => {
  const { db, machine, get, load } = fixture(t);
  machine("reserved", 750.01);
  machine("service", 100, "after_sale");
  machine("shipping", 100);
  machine("other", 100);
  db.exec(`
    INSERT INTO inventory_status_definitions(id,name,allowStockOperations,createdAt,updatedAt)
      VALUES ('a','检测',0,'2026-12-12','2026-12-12'),('b','外借',0,'2026-12-12','2026-12-12');
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy)
      VALUES ('shipment','T','warehouse_main','east','in_transit','operator');
    INSERT INTO transfer_items(id,transferId,inventoryId,sn) VALUES ('t','shipment','shipping','SNshipping');
    INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,createdBy,reservedReplacementId)
      VALUES ('case','SH','service','SNservice','客户','','故障','exchange','operator','reserved');
    INSERT INTO after_sale_stock(id,afterSaleId,inventoryId,stockStatus) VALUES ('store','case','service','stored');
    UPDATE inventory SET deleted=1 WHERE id='other';
  `);
  for (const [id, place, snapshot, definition] of [["paused", "warehouse", '{"locationConfirmed":true}', "a"],
    ["uncertain", "warehouse", "{}", "a"], ["borrowed", "external", "{}", "b"]]) {
    machine(id, 349.49, "custom");
    db.prepare(`INSERT INTO inventory_status_records(id,inventoryId,definitionId,definitionSnapshot,reason,location,
      responsiblePerson,warehouseId,createdBy,createdAt,locationType,allowTransfers)
      VALUES (?,?,?,?,'维修','地点','保管人','warehouse_main','operator','2026-12-12',?,?)`)
      .run(id, id, definition, snapshot, place, Number(definition === "b"));
    db.prepare("UPDATE inventory SET currentStatusRecordId=id WHERE id=?").run(id);
  }
  const { dashboard } = load("@/modules/dashboard/overview");
  const home = dashboard(admin, new URLSearchParams());
  const data = await get("status=all");
  assert.equal(data.stats.inStock, home.stats.inStock);
  assert.equal(data.stats.inStockCost, home.stats.inStockCost);
  assert.equal(data.stats.inStock, 2);
  assert.equal(data.stats.inStockCost, 1099.5);
  assert.equal(data.total, 6);
  const byId = Object.fromEntries(data.items.map(item => [item.id, item]));
  assert.equal(byId.reserved.reservation, "SH");
  assert.equal(byId.reserved.reservationType, "after_sale");
  assert.equal(byId.shipping.reservationType, "transfer");
  assert.deepEqual(byId.reserved.business, []);
  assert.equal(byId.shipping.destination, "调拨在途");
  assert.equal(byId.service.destination, "售后暂存");
  assert.equal(byId.uncertain.destination, "待核实");
  assert.equal(byId.borrowed.customStatusName, "外借");
  assert.deepEqual(byId.borrowed.business, ["transfers"]);
  assert.equal((await get("status=all&business=transfer")).total, 1);
  assert.equal((await get("customStatusId=a&customStatusId=b&status=all")).total, 3);
  assert.equal((await get("customStatusId=a&customStatusId=b&status=current_stock")).total, 1);
  assert.equal((await get("customStatusId=b&status=current_stock")).total, 0);
});

test("rental return uses the actual receipt day, while initial inbound date survives", t => {
  const { db, machine, load } = fixture(t);
  machine("ipad", 1500);
  db.exec(`
    INSERT INTO rental_records(id,rentalNo,inventoryId,sn,brand,model,config,purchasePrice,customerName,customerPhone,
      customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,rentalTotalPrice,deposit,createdBy,status,returnDate)
    VALUES ('r','ZL-1','ipad','SNipad','联想','ThinkPad X1','',1500,'客户','','','2026-12-13','2026-12-21','fixed',0,0,100,0,
      'operator','returned','2026-12-22');
    INSERT INTO inventory_movements(id,inventoryId,movementType,referenceId,createdAt)
      VALUES ('m','ipad','rental_return','r','2026-12-24 06:00:00');
  `);
  const { readInventory } = load("@/modules/inventory/read");
  const { items } = readInventory(admin, new URLSearchParams(), new Date("2026-12-25T16:00:00Z"));
  assert.equal(items[0].inboundDays, 14);
  assert.equal(items[0].days, 4);
});

test("detail scopes movement history, preserves legacy dates and excludes prices, snapshots and notes", async t => {
  const { db, machine, get } = fixture(t);
  machine("east-item", 1300, "in_stock", "east");
  db.exec(`
    INSERT INTO user_warehouses(userId,warehouseId) VALUES ('operator','east');
    INSERT INTO inventory_movements(id,inventoryId,movementType,fromWarehouseId,toWarehouseId,actorId,note,createdAt)
    VALUES ('historical_init','east-item','purchase_in',NULL,'warehouse_main','operator','1300','2026-12-12 08:00:00'),
      ('transfer','east-item','transfer_in','warehouse_main','east','operator','1300','2026-12-12 20:15:00');
  `);
  const query = "inventoryId=east-item";
  const { events } = await get(query, viewer);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { id: "transfer", action: "调拨入库", actor: "experience-qa", location: "总仓 → 东仓", time: "2026-12-13 04:15:00" });
  assert.equal(events[1].time, "2026-12-12 08:00:00");
  assert.doesNotMatch(JSON.stringify(events), /1300|snapshot|note|price/i);
  assert.equal((await get(query, manager)).events.length, 1);
  assert.deepEqual((await get("status=all", viewer)).events, []);
  assert.deepEqual((await get(query, { ...manager, warehouses: [] })).events, []);
});
