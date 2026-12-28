import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

const admin = { id: "actor", role: "admin", status: "active", canViewInventory: true, warehouses: [] };

function fixture(t) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  });
  db.exec(`
    INSERT INTO users(id,username,password,role,status) VALUES ('actor','experience-qa','','admin','active');
    INSERT INTO warehouses(id,code,name,warehouseName,status,createdBy) VALUES ('east','E','东仓','东仓','active','actor');
    INSERT INTO suppliers(id,supplierName,createdBy) VALUES ('vendor','供应商','actor');
    INSERT INTO purchase_orders(id,purchaseNo,supplierOrderNo,supplierId,supplierName,purchaseDate,purchasedBy,createdBy,isInbounded)
      VALUES ('order','CG1','EXT1','vendor','供应商','2026-11-10','actor','actor',1);
    INSERT INTO sales_channels(id,channelName,status,createdBy) VALUES('channel','直营','active','actor'),('off','停用','inactive','actor');
  `);
  function add(id, code, cost, warehouse = "warehouse_main") {
    db.prepare(`INSERT INTO purchase_items(id,purchaseOrderId,productType,brand,model,cpu,ram,storage,screen,sn,purchasePrice)
      VALUES (?,'order','笔记本电脑','联想','T14','i7','16GB','1TB','14',?,?)`).run(id, `SN-${id}`, cost);
    db.prepare(`INSERT INTO inventory(id,purchaseOrderId,purchaseItemId,warehouseId,sn,productType,brand,model,cpu,ram,storage,screen,
      purchasePrice,supplierId,supplierName,status,inboundDate,itemNumber)
      SELECT id,purchaseOrderId,id,?,sn,productType,brand,model,cpu,ram,storage,screen,
        purchasePrice,'vendor','供应商','in_stock','2026-11-10',? FROM purchase_items WHERE id=?`).run(warehouse, code, id);
  }
  add("a", "SC-1081", 5500);
  add("b", "SC-1268", 4840, "east");
  let current = admin;
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => ({ get: () => ({ value: "test" }) }) },
    "@/modules/auth/sessions": { sessionUser: () => current },
  });
  const routes = new Map(["sales", "sales/records", "sales-channels"].map(path => [path, load(`@/app/api/${path}/route`)]));
  async function call(path, method = "GET", body, status = method === "POST" ? 201 : 200, user = admin) {
    current = user;
    const response = await routes.get(path.split("?")[0])[method](new Request(`http://localhost/api/${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
    }));
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (response.headers.get("content-type").includes("csv")) return response.text();
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(result.success, status < 400);
    return result.success ? result.data : result.error;
  }
  const order = {
    saleChannelId: "channel", saleDate: "2026-12-26", saleOrderNo: "平台订单1", trackingNo: "SF-1", operationId: "sale-1",
    items: [
      { inventoryId: "a", sellingPrice: 5880, expectedPurchasePrice: 5500, expectedRam: "16GB", expectedStorage: "1TB",
        expectedSn: "SN-a", expectedWarehouseId: "warehouse_main", assetChange: { ram: "32GB" } },
      { inventoryId: "b", sellingPrice: 5100, expectedPurchasePrice: 4840, expectedRam: "16GB", expectedStorage: "1TB",
        expectedSn: "SN-b", expectedWarehouseId: "east", remark: "=A1" },
    ],
  };
  return { db, call, add, order, load };
}

test("sales access, scan deduplication, warehouse pagination, transfer locks and replacement reservations", async t => {
  const { db, call, add, order } = fixture(t);
  for (const [path, method] of [["sales", "GET"], ["sales", "POST"], ["sales", "PATCH"], ["sales/records?format=csv", "GET"],
    ["sales-channels", "GET"], ["sales-channels", "PATCH"], ["sales-channels", "DELETE"]]) {
    await call(path, method, undefined, 401, null);
    for (const role of ["warehouse_manager", "viewer"]) await call(path, method, undefined, 403, { ...admin, role });
  }
  const scan = await call("sales?sn=sn-B&sn=sc-1081&sn=SN-a&sn=SC-1081&sn=wrong&lookup=1");
  assert.deepEqual(scan.items.map(item => item.id), ["b", "a"]);
  assert.equal(scan.duplicates, 2);
  assert.equal(scan.rejected[0].value, "wrong");
  assert.deepEqual(scan.records, []);
  assert.deepEqual((await call("sales?inventoryId=a&inventoryId=b")).items.map(item => item.id), ["a", "b"]);
  await call(`sales?${"sn=SN-a&".repeat(101)}`, "GET", undefined, 400);
  assert.equal((await call("sales?search=T14%20i7&warehouseId=east")).items[0].id, "b");
  for (let i = 1; i <= 103; i++) add(`batch-${i}`, `ID-${i}`, 100);
  const page = await call("sales?warehouseId=warehouse_main&limit=100&page=2");
  assert.deepEqual([page.total, page.pageSize, page.page, page.items.length], [104, 100, 2, 4]);
  assert.deepEqual(page.channels.map(item => item.id), ["channel"]);
  assert.equal(page.warehouses.length, 2);
  db.exec(`
    INSERT INTO transfers(id,transferNo,sourceWarehouseId,targetWarehouseId,status,createdBy)
      VALUES('t','DB-1','east','warehouse_main','pending','actor');
    INSERT INTO transfer_items(id,transferId,inventoryId,sn) VALUES('ti','t','b','SN-b');
    INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,reservedReplacementId,createdBy)
      VALUES ('ticket','SH-0321','batch-1','SN-batch-1','','','故障','exchange','a','actor');
  `);
  const blocked = await call("sales?sn=SN-a&sn=SC-1268");
  assert.equal(blocked.items.length, 0);
  assert.match(blocked.rejected[0].reason, /SH-0321/);
  assert.match(blocked.rejected[1].reason, /DB-1/);
  await call("sales", "POST", order, 409);
});

test("whole-order conflict, late rollback, exact replay and cancellation preserve the hardware change", async t => {
  const { db, call, order } = fixture(t);
  await call("sales", "POST", { ...order, saleDate: "2026-02-29" }, 400);
  await call("sales", "POST", { ...order, saleChannelId: "off" }, 409);
  await call("sales", "POST", { ...order, items: [order.items[0], order.items[0]] }, 400);
  for (const sellingPrice of [null, -1, 0.001, ""]) {
    await call("sales", "POST", { ...order, items: [{ ...order.items[0], sellingPrice }] }, 400);
  }
  db.exec("UPDATE inventory SET storage='2TB' WHERE id='b'");
  const failed = await call("sales", "POST", order, 409);
  assert.deepEqual(failed.details, { inventoryId: "b", itemIndex: 1 });
  db.exec(`UPDATE inventory SET storage='1TB' WHERE id='b';
    CREATE TRIGGER stale_device BEFORE UPDATE OF status ON inventory WHEN OLD.id='b' BEGIN SELECT RAISE(IGNORE); END;`);
  await call("sales", "POST", order, 409);
  for (const table of ["sales_records", "sales_record_items", "operation_receipts", "inventory_movements"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0);
  }
  assert.deepEqual(db.prepare("SELECT status,ram FROM inventory WHERE id='a'").get(), { status: "in_stock", ram: "16GB" });
  db.exec("DROP TRIGGER stale_device");
  const sale = await call("sales", "POST", order);
  assert.deepEqual([sale.recordNo, sale.totalQuantity, sale.totalAmount, sale.totalCost, sale.totalProfit], ["XS20261226001", 2, 10980, 10340, 640]);
  assert.deepEqual(await call("sales", "POST", order), sale);
  await call("sales", "POST", { ...order, trackingNo: "changed" }, 409);
  await call("sales", "POST", { ...order, operationId: "again" }, 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM sales_record_items").pluck().get(), 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements").pluck().get(), 3);
  const saleDetails = await call(`sales/records?id=${sale.id}`);
  assert.equal(saleDetails.order.items[0].assetChange.after.ram, "32GB");
  assert.equal(saleDetails.cancelBlocked, "");
  const cancel = { operationId: "cancel", id: sale.id, action: "cancel", reason: "更正单价" };
  await call("sales", "PATCH", { ...cancel, reason: "" }, 400);
  const cancelled = await call("sales", "PATCH", cancel);
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(await call("sales", "PATCH", cancel), cancelled);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements WHERE movementType='sale_cancel'").pluck().get(), 2);
  assert.deepEqual(db.prepare("SELECT status,ram,sellingPrice FROM inventory WHERE id='a'").get(), { status: "in_stock", ram: "32GB", sellingPrice: null });
  const cancelledRows = await call("sales/records?status=cancelled&view=orders");
  assert.equal(cancelledRows.items[0].amount, 10980);
  assert.equal(cancelledRows.summary.amount, 0);
  assert.equal(db.prepare("SELECT usageCount FROM sales_channels WHERE id='channel'").pluck().get(), 0);
  db.exec("UPDATE users SET status='disabled' WHERE id='actor'");
  await call("sales", "POST", order, 403);
});

test("channel history, version checks, soft deletion and rollback accounting follow persistent channel identity", async t => {
  const { call, db, order } = fixture(t);
  const input = { channelName: "自营", channelType: "线上", contactInfo: "联系资料", remark: "渠道备注", operationId: "new" };
  const created = await call("sales-channels", "POST", input);
  assert.deepEqual(await call("sales-channels", "POST", input), created);
  assert.equal((await call("sales-channels?status=active&search=联系资料")).total, 1);
  const edit = { id: created.id, expectedUpdatedAt: created.updatedAt, operationId: "disable", status: "inactive" };
  const disabled = await call("sales-channels", "PATCH", edit);
  await call("sales-channels", "PATCH", { ...edit, operationId: "stale", status: "active" }, 409);
  await call("sales-channels", "PATCH", { ...edit, expectedUpdatedAt: disabled.updatedAt, status: "active", operationId: "enable" });
  const sale = await call("sales", "POST", { ...order, saleChannelId: created.id });
  const used = (await call("sales-channels?search=自营")).items[0];
  assert.equal(used.usageCount, 2);
  const updated = await call("sales-channels", "PATCH", { id: used.id, operationId: "rename", expectedUpdatedAt: used.updatedAt, channelName: "改名" });
  const path = `sales-channels?${new URLSearchParams({ id: used.id, expectedUpdatedAt: updated.updatedAt, operationId: "remove" })}`;
  await call(path, "DELETE");
  await call(path, "DELETE");
  assert.equal((await call("sales-channels?search=改名")).total, 0);
  assert.equal((await call("sales/records?channel=自营")).summary.quantity, 2);
  await call("sales-channels", "POST", { ...input, operationId: "different" }, 409);
  await call("sales", "PATCH", { id: sale.id, action: "cancel", reason: "退回", operationId: "cancel" });
  assert.deepEqual(db.prepare("SELECT deleted,usageCount FROM sales_channels WHERE id=?").get(used.id), { deleted: 1, usageCount: 0 });
});

test("a reviewed channel must still match, and receipts keep the booked channel after a rename", async t => {
  const { call, db, order } = fixture(t);
  const [channel] = (await call("sales")).channels;
  const quoted = { ...order, expectedChannelName: channel.channelName };
  const renamed = await call("sales-channels", "PATCH", {
    id: channel.id, operationId: "rename-before", expectedUpdatedAt: channel.updatedAt, channelName: "门店",
  });
  for (const saleChannelId of [channel.id, "off", "missing"]) {
    const rejected = await call("sales", "POST", { ...quoted, saleChannelId }, 409);
    assert.equal(rejected.details.kind, "channel_changed");
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM sales_records").pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE status='in_stock' AND ram='16GB'").pluck().get(), 2);
  const revised = { ...quoted, expectedChannelName: renamed.channelName };
  const sale = await call("sales", "POST", revised);
  assert.deepEqual([sale.saleChannel, sale.totalAmount], ["门店", 10980]);
  const [used] = (await call("sales")).channels;
  await call("sales-channels", "PATCH", {
    id: used.id, operationId: "rename-after", expectedUpdatedAt: used.updatedAt, channelName: "门店二组",
  });
  assert.deepEqual(await call("sales", "POST", revised), sale);
  const cancelled = await call("sales", "PATCH", { action: "cancel", id: sale.id, operationId: "cancel", reason: "调整" });
  assert.equal(cancelled.saleChannel, "门店");
});

test("legacy payloads and stored receipts replay without adding a channel or writing a second sale", async t => {
  const { call, db, order } = fixture(t);
  const sale = await call("sales", "POST", order);
  assert.equal(sale.saleChannel, "直营");
  delete sale.saleChannel;
  db.prepare("UPDATE operation_receipts SET result=? WHERE operationId=?").run(JSON.stringify(sale), order.operationId);
  assert.deepEqual(await call("sales", "POST", order), sale);
  assert.equal(db.prepare("SELECT COUNT(*) FROM sales_records").pluck().get(), 1);
});

test("a disabled source warehouse blocks the whole cancellation even after its name is reused", async t => {
  const { call, db, order, add } = fixture(t);
  const sale = await call("sales", "POST", order);
  const cancel = { action: "cancel", id: sale.id, reason: "更正", operationId: "cancel" };
  const detail = `sales/records?id=${sale.id}`;
  assert.equal((await call(detail)).cancelBlocked, "");
  db.exec(`UPDATE warehouses SET status='disabled' WHERE id='east';
    INSERT INTO warehouses(id,code,name,status,createdBy) VALUES ('new-east','E2','东仓','active','actor')`);
  const rejected = await call("sales", "PATCH", cancel, 409);
  assert.deepEqual(rejected.details, { inventoryId: "b", itemIndex: 1 });
  assert.match(rejected.message, /SN-b.*原仓库.*停用/);
  assert.equal((await call(detail)).cancelBlocked, rejected.message);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE status='sold'").pluck().get(), 2);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory_movements WHERE movementType='sale_cancel'").pluck().get(), 0);
  add("c", "SC-1269", 4840, "new-east");
  const desk = await call("sales");
  assert.deepEqual(desk.warehouses.filter(site => site.name === "东仓"), [
    { id: "new-east", code: "E2", name: "东仓", status: "active" },
  ]);
  await call("sales", "POST", { ...order, operationId: "sale-new", saleOrderNo: "新仓订单", items: [
    { ...order.items[1], inventoryId: "c", expectedSn: "SN-c", expectedWarehouseId: "new-east", sellingPrice: 5200 },
  ] });
  const history = await call("sales/records?warehouseId=east");
  assert.deepEqual(history.warehouses.filter(site => site.name === "东仓"), [
    { id: "east", code: "E", name: "东仓", status: "disabled" },
    { id: "new-east", code: "E2", name: "东仓", status: "active" },
  ]);
  assert.equal(history.summary.amount, 5100);
  assert.equal((await call("sales/records?warehouseId=new-east")).summary.amount, 5200);
  db.exec("UPDATE warehouses SET status='active' WHERE id='east'");
  assert.equal((await call(detail)).cancelBlocked, "");
  assert.equal((await call("sales", "PATCH", cancel)).status, "cancelled");
  assert.deepEqual(db.prepare("SELECT id,warehouseId FROM inventory WHERE status='in_stock' ORDER BY id").all(), [
    { id: "a", warehouseId: "warehouse_main" }, { id: "b", warehouseId: "east" },
  ]);
});

test("multi-warehouse snapshot reports include effective buyouts once and exclude exchanged deliveries from revenue", async t => {
  const { call, db, order, load } = fixture(t);
  const created = await call("sales", "POST", order);
  db.exec("UPDATE inventory SET purchasePrice=10 WHERE id='a'");
  const older = [
    { inventoryId: "a", sn: "OLD", brand: "Dell", model: "XPS", purchasePrice: 1800, sellingPrice: 2000, profit: 200, warehouseId: "east" },
    { inventoryId: "b", sn: "REPLACEMENT", itemType: "exchange", afterSaleId: "old-ticket", warehouseId: "east" },
  ];
  db.prepare(`INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,items,totalQuantity,totalCost,totalAmount,totalProfit,
    transactionType,createdBy,createdAt) VALUES('old','XS-OLD','租赁买断','BUY','2026-12-25',?,1,1800,2000,200,'rental_buyout','actor','2026-12-25 10:30:00')`)
    .run(JSON.stringify(older));
  db.exec(`INSERT INTO sales_record_items(id,salesRecordId,inventoryId,sn,warehouseId,purchasePrice,sellingPrice,profit)
    VALUES ('unmarked','old','b','REPLACEMENT','east',1,9999,9998)`);
  const report = await call("sales/records?view=machines&pageSize=1");
  assert.equal(report.total, 4);
  assert.equal(report.items.length, 1);
  assert.deepEqual(report.summary, { quantity: 3, amount: 12980, cost: 12140, profit: 840, orders: 2, exchangeQuantity: 1 });
  assert.deepEqual(report.byDate.map(row => [row.name, row.amount]), [["2026-12-26",10980], ["2026-12-25",2000]]);
  assert.equal(report.byChannel[0].amount, 10980);
  const dashboard = load("@/modules/dashboard/overview").dashboard(admin, new URLSearchParams("period=custom&dateFrom=2026-12-25&dateTo=2026-12-26"));
  assert.equal(dashboard.stats.salesAmount, report.summary.amount);
  const subset = await call("sales/records?warehouseId=east&dateFrom=2026-12-26&view=orders&search=联想%20SC-1268");
  assert.deepEqual([subset.items[0].quantity, subset.summary.amount, subset.summary.cost], [1, 5100, 4840]);
  const full = await call(`sales/records?id=${created.id}`);
  assert.equal(full.order.items.length, 2);
  assert.equal(full.order.cost, 10340);
  const old = await call("sales/records?id=old");
  assert.equal(old.order.items[0].outboundAt, "2026-12-25 18:30:00");
  assert.match(old.cancelBlocked, /租赁买断/);
  await call("sales", "PATCH", { id: "old", reason: "纠正", action: "cancel", operationId: "cancel" }, 409);
  const csv = await call("sales/records?format=csv&pageSize=1");
  assert.equal(csv.split("\r\n").length, 5);
  assert.match(csv, /'\=A1/);
  assert.match(csv, /换货交付/);
  assert.equal((await call("sales/records?view=orders&format=csv")).split("\r\n").length, 3);
  await call("sales/records?dateFrom=2026-12-26&dateTo=2026-12-25", "GET", undefined, 400);
  await call("sales/records?id=XS-OLD", "GET", undefined, 404);
});

test("external stock, explicit permission and faithful reversal of the original registration", async t => {
  const { call, db, order } = fixture(t);
  db.exec(`INSERT INTO inventory_status_definitions (id,name,createdAt,updatedAt) VALUES('loan','送测','2026-11-10','2026-11-10');
    INSERT INTO inventory_status_records(id,inventoryId,definitionId,definitionSnapshot,reason,location,responsiblePerson,warehouseId,
      createdBy,createdAt,locationType,allowSales,allowRentals,allowTransfers,allowSupplierReturns)
      VALUES ('loc','a','loan','{}','送测','厂商','甲','warehouse_main','actor','2026-11-10','external',0,0,0,0);
    UPDATE inventory SET status='custom',currentStatusRecordId='loc' WHERE id='a'`);
  await call("sales", "POST", order, 409);
  db.exec("UPDATE inventory_status_records SET allowSales=1 WHERE id='loc'");
  assert.equal((await call("sales?sn=SN-a")).items[0].customStatusName, "送测");
  order.items[0].sellingPrice = 0;
  const sale = await call("sales", "POST", order);
  const cancel = { action: "cancel", id: sale.id, reason: "退回", operationId: "cancel" };
  assert.equal(sale.totalAmount, 5100);
  assert.equal(db.prepare("SELECT closingReferenceId FROM inventory_status_records").pluck().get(), sale.id);
  db.exec("UPDATE inventory_status_records SET responsiblePerson='乙'");
  await call("sales", "PATCH", cancel, 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE status='sold'").pluck().get(), 2);
  db.exec("UPDATE inventory_status_records SET responsiblePerson='甲'");
  await call("sales", "PATCH", cancel);
  assert.deepEqual(db.prepare("SELECT status,currentStatusRecordId,ram FROM inventory WHERE id='a'").get(),
    { status: "custom", currentStatusRecordId: "loc", ram: "32GB" });
  assert.equal(db.prepare("SELECT closedAt FROM inventory_status_records").pluck().get(), null);
  assert.equal(db.prepare("SELECT toWarehouseId FROM inventory_movements WHERE movementType='sale_cancel' AND inventoryId='a'").pluck().get(), null);
});

test("a subsequent work order, return receipt or movement blocks the entire sale cancellation", async t => {
  const { call, db, order } = fixture(t);
  const sale = await call("sales", "POST", order);
  const cancel = { action: "cancel", id: sale.id, reason: "纠正", operationId: "cancel" };
  db.prepare(`INSERT INTO after_sale_records(id,afterSaleNo,inventoryId,sn,customerName,customerPhone,issueType,resolutionType,salesRecordId,createdBy)
    VALUES ('ticket','SH-0328','b','SN-b','','','故障','repair',?,'actor')`).run(sale.id);
  const detail = await call(`sales/records?id=${sale.id}`);
  assert.equal(detail.afterSales[0].afterSaleNo, "SH-0328");
  assert.match(detail.cancelBlocked, /SH-0328/);
  await call("sales", "PATCH", cancel, 409);
  db.exec("UPDATE after_sale_records SET status='cancelled'");
  db.prepare("INSERT INTO return_receipts(id,receiptNo,inventoryId,salesRecordId) VALUES('return','R','b',?)").run(sale.id);
  assert.match((await call("sales", "PATCH", cancel, 409)).message, /凭证/);
  db.exec(`DELETE FROM return_receipts;
    INSERT INTO inventory_movements(id,inventoryId,movementType,referenceId,actorId) VALUES('late','b','after_sale_cancel','ticket','actor')`);
  assert.match((await call("sales", "PATCH", cancel, 409)).message, /后续业务/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM inventory WHERE status='sold'").pluck().get(), 2);
});
