import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const admin = { id: "operator", status: "active", role: "admin", canViewInventory: true, warehouses: [] };
const october = "dashboard?period=custom&dateFrom=2026-10-01&dateTo=2026-10-31";

function fixture(t) {
  const db = new Database(":memory:");
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  db.exec(`
    INSERT INTO users(id,username,password,role,status) VALUES
      ('operator','experience-qa','','admin','active'), ('manager','m','','warehouse_manager','active');
    INSERT INTO warehouses(id,code,name,warehouseName,status,createdBy) VALUES
      ('east','E','东仓','东仓','active','operator'), ('closed','C','旧仓','旧仓','inactive','operator');
    INSERT INTO user_warehouses(userId,warehouseId) VALUES ('manager','east'),('manager','closed');
    INSERT INTO suppliers(id,supplierName,createdBy) VALUES ('source','供应商','operator');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('po','CG','EXT','source','供应商','2026-10-01','operator','operator',1);
  `);
  function machine(id, price, status = "in_stock", warehouse = "warehouse_main") {
    db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
      VALUES (?, 'po','笔记本电脑','ThinkPad','X390','i5','16GB','512GB','13.3',?,?)`).run(id, id, price);
    db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,
      storage,screen,purchasePrice,supplierId,supplierName,status,inboundDate)
      SELECT id,purchaseOrderId,id,?,sn,productType,brand,model,cpu,ram,storage,screen,purchasePrice,'source','供应商',?,'2026-10-01'
      FROM purchase_items WHERE id=?`).run(warehouse, status, id);
  }
  let identity;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => identity },
  });
  async function get(path, user = admin, status = 200) {
    identity = user;
    const route = load(`@/app/api/${path.split("?")[0]}/route`);
    const response = await route.GET(new Request(`http://localhost/api/${path}`));
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(body.success, status === 200);
    return body.success ? body.data : body.error;
  }
  return { db, machine, load, get };
}

test("Beijing day and month boundaries, invalid ranges and role-specific reads", async t => {
  const { load, get } = fixture(t);
  const { resolveDashboardPeriod } = load("@/modules/dashboard/period");
  const period = key => resolveDashboardPeriod(new URLSearchParams({ period: key }), new Date("2024-02-29T16:00:00Z"));
  assert.equal(period("thisMonth").dateTo, "2024-03-01");
  assert.equal(period("lastMonth").dateTo, "2024-02-29");
  assert.equal(period("last7Days").dateFrom, "2024-02-24");
  for (const range of ["period=invalid", "period=custom&dateFrom=2026-02-29&dateTo=2026-03-01",
    "period=custom&dateFrom=2026-10-02&dateTo=2026-10-01"]) {
    assert.equal((await get(`dashboard?${range}`, admin, 400)).code, "VALIDATION_ERROR");
  }
  for (const route of ["dashboard", "warehouses", "alerts"]) await get(route, null, 401);
  const manager = { ...admin, role: "warehouse_manager", id: "manager" };
  const viewer = { ...admin, role: "viewer" };
  await get("dashboard", manager, 403);
  await get("dashboard", viewer, 403);
  await get("alerts", viewer, 403);
  assert.deepEqual(await get("alerts", manager), { items: [] });
  assert.deepEqual(await get("alerts"), { items: [] });
  assert.deepEqual((await get("warehouses", manager)).map(w => w.id), ["east"]);
  assert.deepEqual((await get("warehouses", viewer)).map(w => w.id), ["warehouse_main", "east"]);
  assert.deepEqual((await get("warehouses?resource=transfer-targets", manager)).map(w => w.id), ["warehouse_main", "east"]);
  await get("warehouses?resource=transfer-targets", viewer, 403);
  await get("warehouses", { ...manager, canViewInventory: false }, 403);
  await get("dashboard?warehouseId=closed", admin, 403);
  await get("dashboard?warehouseId=unknown", admin, 403);
});

test("warehouse stock uses physical location, retains reserved units and separates the pending count from its digest", async t => {
  const { db, get, machine } = fixture(t);
  machine("reserved", 750.01);
  machine("remote", 999.99, "in_stock", "east");
  machine("transit", 450);
  machine("service", 120, "after_sale");
  db.exec(`
    INSERT INTO inventory_status_definitions(id,name,color,allowStockOperations,isActive,createdBy,updatedBy,createdAt,updatedAt)
      VALUES ('hold','暂停','#555',0,1,'operator','operator','2026-10-01','2026-10-01');
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy)
      VALUES ('shipment','T','warehouse_main','east','in_transit','operator');
    INSERT INTO transfer_items(id,transferId,inventoryId,sn) VALUES ('t','shipment','transit','transit');
    INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,createdBy,reservedReplacementId)
      VALUES ('case','SH','service','service','客户','','故障','exchange','operator','reserved');
    INSERT INTO return_orders(id,returnNo,items,purchaseOrderId,purchaseOrderNo,supplierId,supplierName,returnReason,refundAmount,createdBy)
      VALUES ('r','RT','[]','po','CG','source','供应商','测试退供',100,'operator');
  `);
  for (const [id, place, snapshot] of [["paused", "warehouse", '{"locationConfirmed":true}'],
    ["uncertain", "warehouse", "{}"], ["external", "external", '{"locationConfirmed":true}']]) {
    machine(id, 349.49, "custom");
    db.prepare(`INSERT INTO inventory_status_records(id,inventoryId,definitionId,definitionSnapshot,reason,location,
      responsiblePerson,warehouseId,createdBy,createdAt,locationType)
      VALUES (?,?,'hold',?,'维修','地点','保管人','warehouse_main','operator','2026-10-01',?)`).run(id, id, snapshot, place);
    db.prepare("UPDATE inventory SET currentStatusRecordId=id WHERE id=?").run(id);
  }
  for (let i = 7; i >= 1; i--) {
    db.prepare(`INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES (?,?,?,'source','供应商',?,'operator','operator',0)`).run(`draft${i}`, `CG${i}`, `EXT${i}`, `2026-09-0${i}`);
  }
  const all = await get(october);
  assert.equal(all.stats.inStock, 3);
  assert.equal(all.stats.inStockCost, 2099.49);
  assert.deepEqual(all.warehouseStock, [{ warehouseId: "warehouse_main", count: 2 }, { warehouseId: "east", count: 1 }]);
  assert.equal(all.stats.pendingOrderCount, 7);
  assert.equal(all.stats.pendingReturnCount, 1);
  assert.deepEqual(all.pendingOrders.map(order => order.id), ["draft1", "draft2", "draft3", "draft4", "draft5"]);
  machine("retained", 100, "in_stock", "closed");
  const scoped = await get(`${october}&warehouseId=warehouse_main`);
  assert.equal(scoped.allWarehouseStock, 4);
  assert.equal(scoped.stats.inStock, 2);
  assert.equal(scoped.stats.inStockCost, 1099.5);
  assert.equal(scoped.stats.pendingOrderCount, 7);
  const restricted = await get(october, { ...admin, canViewInventory: false });
  assert.equal(restricted.canViewInventory, false);
  assert.equal(restricted.stats.inStock, 0);
  assert.equal(restricted.stats.inStockCost, 0);
  assert.equal(restricted.allWarehouseStock, 0);
  assert.deepEqual(restricted.warehouseStock, []);
  assert.equal(restricted.stats.pendingReturnCount, 0);
  assert.equal(restricted.stats.pendingOrderCount, 7);
});

test("sale snapshots survive old JSON, normalization, exchange backfills, cancellation and later resale", async t => {
  const { db, get, machine } = fixture(t);
  machine("sold", 9000, "sold");
  machine("replacement", 8000, "sold");
  const order = db.prepare(`INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,items,
    totalQuantity,totalCost,totalAmount,totalProfit,createdBy,status,transactionType)
    VALUES (?,?,'渠道',?,?,?,1,1,1,1,'operator',?,?)`);
  const sale = { inventoryId: "sold", sellingPrice: 200, purchasePrice: 100 };
  const exchange = { inventoryId: "replacement", sellingPrice: 200, afterSaleId: "case" };
  for (const [id, date, lines] of [["early", "2026-10-01", [sale, sale, exchange]], ["buyout", "2026-10-31", [sale]],
    ["cancelled", "2026-10-02", [sale]], ["late", "2026-11-01", [sale]], ["exchange", "2026-10-09", [exchange]]]) {
    order.run(id, id, id, date, JSON.stringify(lines), id === "cancelled" ? "cancelled" : "completed",
      id === "buyout" ? "rental_buyout" : "regular");
  }
  db.exec(`INSERT INTO sales_record_items(id,salesRecordId,inventoryId,sn,sellingPrice,purchasePrice,profit) VALUES
    ('line','early','sold','sold',250,100,150),('old','early','replacement','replacement',250,100,150)`);
  const data = await get(`${october}&warehouseId=east`);
  assert.equal(data.stats.salesQuantity, 2);
  assert.equal(data.stats.salesAmount, 450);
  assert.equal(data.stats.salesProfit, 250);
  assert.deepEqual(data.byDate, [
    { name: "2026-10-01", quantity: 1, amount: 250, profit: 150 },
    { name: "2026-10-31", quantity: 1, amount: 200, profit: 100 },
  ]);
  assert.equal((await get(october, { ...admin, canViewInventory: false })).stats.salesAmount, 450);
});

test("alerts group approvals and rental due dates, preserve service and legacy order links and recalculate reversals", t => {
  const { db, machine, load } = fixture(t);
  const { alerts } = load("@/modules/dashboard/alerts");
  const now = new Date("2026-10-31T16:00:00Z"); // Beijing midnight on November 1
  const read = () => alerts(admin, now).items;
  machine("service", 300, "after_sale");
  machine("recent", 300, "after_sale");
  db.exec(`
    INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,createdBy,
      receivedAt,returnTrackingNo,status) VALUES
      ('a/b','SH','service','service','客户','','故障','exchange','operator','2026-10-30 16:00:00','SF1','received'),
      ('later','SH2','recent','recent','客户','','故障','repair','operator','2026-10-30T16:00:01Z','SF2','processing');
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy) VALUES
      ('one','T1','warehouse_main','east','pending','operator'), ('two','T2','east','warehouse_main','pending','operator');
    INSERT INTO users(id,username,password,status) VALUES ('new','pending','','pending');
    INSERT INTO rental_orders(id,rentalNo,customerName,customerPhone,customerAddress,rentalStartDate,rentalEndDate,rentalType,createdBy)
      VALUES ('running','ZL-1','客户','','','2026-10-01','2026-11-05','fixed','operator'),
             ('ended','ZL-2','客户','','','2026-10-01','2026-10-30','fixed','operator');
  `);
  const rental = db.prepare(`INSERT INTO rental_records(id,rentalNo,rentalOrderId,inventoryId,sn,brand,model,config,purchasePrice,
    customerName,customerPhone,customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,
    rentalTotalPrice,deposit,createdBy,status) VALUES (?,?,?,?,?,'ThinkPad','X390','',100,'客户','','','2026-10-01',?,'fixed',0,0,100,0,'operator',?)`);
  for (const [id, due, orderId, status = "renting"] of [
    ["past", "2026-10-31", "running"], ["today", "2026-11-01", "running"], ["soon", "2026-11-04", "running"],
    ["later", "2026-11-05", "running"], ["legacy", "2026-11-03", null], ["returned", "2026-10-30", "ended", "returned"],
    ["purchased", "2026-10-30", "ended", "purchased"],
  ]) {
    machine(id, 100, status === "returned" ? "in_stock" : status);
    rental.run(id, id, orderId, id, id, due, status);
  }
  db.exec(`
    INSERT INTO rental_order_settlements(id,paymentPlan,collectionDate,createdAt,updatedBy,updatedAt) VALUES
      ('running','postpaid','2026-11-01','2026-10-01','operator','2026-10-01'),
      ('ended','prepaid',NULL,'2026-10-01','operator','2026-10-01');
    INSERT INTO rental_renewals(id,batchId,rentalRecordId,rentalOrderId,periodStartDate,previousEndDate,newEndDate,billingUnit,
      duration,priceMode,unitPrice,totalAmount,depositBefore,depositAfter,actorId)
      VALUES ('period','batch','returned','ended','2026-10-28','2026-10-27','2026-10-30','fixed',0,'custom_total',0,10,0,0,'operator');
  `);
  const entry = db.prepare(`INSERT INTO rental_settlement_entries(id,rentalOrderId,kind,amountCents,occurredOn,
    reversesEntryId,operationId,requestData,actorId,createdAt,depositAppliedCents)
    VALUES (?,'ended',?,?,'2026-10-30',?,?,'{}','operator','2026-10-30',?)`);
  entry.run("first", "payment", 10000, null, "first", 0);
  entry.run("second", "payment", 11000, null, "second", 0);
  const items = read();
  assert.equal(items.length, 5);
  assert.equal(items[0].href, "/after-sales?recordId=a%2Fb");
  assert.match(items[0].title, /SF1.*待备货/);
  assert.match(items[0].detail, /2026-10-31 00:00:00/);
  assert.match(items[1].detail, /2 条调拨/);
  assert.equal(items[2].href, "/settings/users?status=pending");
  assert.equal(items[3].href, "/rental?orderKey=order%3Arunning");
  assert.match(items[3].detail, /逾期 1 台 · 今日到期 1 台 · 3 天内到期 1 台 · 最早到期 2026-10-31/);
  assert.equal(items[4].href, "/rental?orderKey=legacy%3Alegacy");
  entry.run("reverse", "reversal", 0, "second", "reverse", 0);
  const ended = read().at(-1);
  assert.equal(ended.href, "/rental?orderKey=order%3Aended&panel=settlement");
  assert.match(ended.detail, /110\.00/);
  assert.equal(ended.level, "warning");
  entry.run("adjust", "adjustment", 750, null, "adjust", 0);
  entry.run("refund", "refund", 100, null, "refund", 0);
  entry.run("credit", "deposit", 2000, null, "credit", 2000);
  db.exec("UPDATE rental_order_settlements SET collectionDate='2026-10-31' WHERE id='running'");
  const followUps = read().slice(5);
  assert.equal(followUps.length, 2);
  assert.equal(followUps[0].level, "danger");
  assert.match(followUps[0].detail, /400\.00.*2026-10-31/);
  assert.match(followUps[1].detail, /98\.50/);
});
