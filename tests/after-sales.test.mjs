import assert from "node:assert/strict";
import test from "node:test";
import { fixture, apply, paused } from "./inventory-actions-fixture.mjs";
import { matchesSerial } from "../src/modules/after-sales/workflow.ts";

function setup(t) {
  const context = fixture(t);
  const { db, request } = context;
  db.exec(`INSERT INTO sales_records(id,recordNo,saleChannel,saleOrderNo,saleDate,items,totalQuantity,totalCost,totalAmount,totalProfit,createdBy)
    VALUES ('old','XS-QA','体验渠道','WEB-009','2026-12-20','[{"inventoryId":"sold","sn":"SN-sold","warehouseId":"east","sellingPrice":4150.25,"purchasePrice":3200}]',1,3200,4150.25,950.25,'admin');`);
  let sequence = 0;
  const read = id => request(`after-sales?id=${id}`);
  const source = async (id = "sold") => (await request(`after-sales?resource=sold&inventoryId=${id}`)).items[0];
  const start = async (resolutionType = "exchange", changes = {}, status = 201) => {
    const data = { inventoryId: "sold", operationId: `open-${++sequence}`, resolutionType, issueType: "屏幕故障", returnTrackingNo: "SF1001",
      expectedRevision: (await source()).revision, ...changes };
    const result = await request("after-sales", "POST", data, status);
    if (status === 201) assert.deepEqual(await request("after-sales", "POST", data, status), result);
    return result;
  };
  const change = async (item, action, fields = {}, expected = 200) => {
    const data = { id: item.id, expectedRevision: item.revision, expectedReplacementInventoryId: item.reservedReplacementId,
      action, operationId: `action-${++sequence}`, ...fields };
    const result = await request("after-sales", "PATCH", data, expected);
    if (expected === 200) assert.deepEqual(await request("after-sales", "PATCH", data), result);
    return read(item.id);
  };
  return { ...context, read, source, start, change };
}

test("exchange consumes exactly one reservation and keeps the original stored for physical inspection", async t => {
  const { start, read, change, request, db, source } = setup(t);
  const ticket = await start();
  const created = await read(ticket.id);
  assert.equal(created.source.sellingPrice, 4150.25);
  await start("repair", {}, 409);
  await change(created, "reserve_exchange", { replacementInventoryId: "b" }, 409);
  const received = await change(created, "receive", { condition: "外观完好", note: "待测" });
  assert.equal(received.stockStatus, "stored");
  await change(created, "receive", {}, 409);
  await change(received, "reserve_exchange", { replacementInventoryId: "reserved" }, 409);
  const reserved = await change(received, "reserve_exchange", { replacementInventoryId: "a" });
  assert.equal(reserved.status, "processing");
  assert.equal((await request("sales?sn=SN-a")).rejected[0].reason.includes(ticket.afterSaleNo), true);
  assert.equal((await request("inventory?status=current_stock&inventoryId=a")).items[0].reservation, ticket.afterSaleNo);
  assert.equal((await request("inventory?status=current_stock&inventoryId=a")).items[0].serviceId, ticket.id);
  await change(reserved, "release_exchange", { expectedReplacementInventoryId: "b" }, 409);
  const free = await change(reserved, "release_exchange");
  assert.equal(free.stockStatus, "stored");
  assert.equal(free.status, "processing");
  assert.equal((await request("sales?sn=SN-a")).items.length, 1);
  const next = await change(free, "reserve_exchange", { replacementInventoryId: "b" });
  const selected = await change(next, "reserve_exchange", { replacementInventoryId: "a" });
  assert.equal((await request("sales?sn=SN-b")).items.length, 1);
  await change(next, "release_exchange", {}, 409);
  const shipment = { shippingTrackingNo: "SF1002", confirmedReplacementSn: "sn-A；" };
  await change(selected, "ship_exchange", { ...shipment, confirmedReplacementSn: "SC-a" }, 400);
  await change(selected, "ship_exchange", { ...shipment, shippingTrackingNo: "sf1001" }, 400);
  await change(selected, "ship_exchange", { ...shipment, expectedReplacementInventoryId: "b" }, 409);
  assert.equal((await read(ticket.id)).reservedReplacementId, "a");
  const shipped = await change(selected, "ship_exchange", shipment);
  assert.equal(shipped.progress, "awaiting_original_disposition");
  assert.equal(shipped.status, "resolved");
  assert.equal(shipped.stockStatus, "stored");
  assert.equal(shipped.replacementSn, "SN-a");
  assert.equal((await request("after-sales?scope=todo&location=stored&search=SF1002")).total, 1);
  const list = await request("after-sales?progress=awaiting_original_disposition&page=8&pageSize=1");
  assert.deepEqual([list.page, list.total, list.items[0].id], [1, 1, ticket.id]);
  assert.equal((await request("inventory?inventoryId=sold&status=all")).items[0].serviceId, ticket.id);
  assert.equal((await request("after-sales?scope=history&search=SN-a")).total, 0);
  assert.equal((await source("a")).salesRecordId, "old");
  assert.equal((await request("inventory?status=after_sale&inventoryId=sold")).total, 1);
  const sale = await request("sales/records?id=old");
  assert.deepEqual([sale.order.amount, sale.order.quantity, sale.order.exchangeQuantity], [4150.25, 1, 1]);
  assert.equal(sale.afterSales[0].replacementSn, "SN-a");
  assert.match(sale.cancelBlocked, /售后/);
  const overview = await request("dashboard?period=custom&dateFrom=2026-12-20&dateTo=2026-12-20");
  assert.equal(overview.stats.salesAmount, 4150.25);
  await change(shipped, "restock", { passed: false, condition: "有故障" }, 400);
  await change(shipped, "restock", { passed: true }, 400);
  const done = await change(shipped, "restock", { passed: true, condition: "检测合格" });
  assert.equal(done.stockStatus, "restocked");
  assert.equal((await request("after-sales?scope=todo&search=SF1001")).total, 0);
  assert.equal((await request("after-sales?scope=history&search=SF1001")).total, 1);
  assert.equal(db.prepare("SELECT status FROM inventory WHERE id='sold'").pluck().get(), "in_stock");
  assert.equal(db.prepare("SELECT count(*) FROM inventory_movements WHERE movementType='exchange_out'").pluck().get(), 1);
  assert.ok(matchesSerial(" SN-A,", "SN-a"));
  assert.ok(!matchesSerial("sn-a,sn-b", "SN-A"));
});

test("return orders and after-sales are separate, price comes from the effective sale and lost responses replay one receipt", async t => {
  const { start, request, db, read, source } = setup(t);
  for (const user of [null, "viewer", "manager"]) {
    for (const method of ["GET", "POST", "PATCH"]) await request("after-sales", method, method === "GET" ? undefined : {}, user ? 403 : 401, user);
  }
  await request("after-sales?location=other", "GET", undefined, 400);
  await request("after-sales?scope=other", "GET", undefined, 400);
  assert.equal((await request("after-sales?resource=sold&search=WEB-009")).items[0].inventoryId, "sold");
  await start("customer_return", {}, 400);
  const previous = await source();
  db.prepare(`UPDATE sales_records SET items=json_set(items,'$[0].sellingPrice',4190.5) WHERE id='old'`).run();
  await start("customer_return", { expectedRevision: previous.revision, refundConfirmed: true }, 409);
  const created = await start("customer_return", { refundConfirmed: true, refundAmount: 1 });
  const item = await read(created.id);
  assert.equal(item.receiptNo, created.receiptNo);
  assert.equal(item.refundAmount, 4190.5);
  assert.equal(item.source.sellingPrice, 4190.5);
  assert.equal(db.prepare("SELECT COUNT(*) FROM return_receipts").pluck().get(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM return_orders").pluck().get(), 0);
  assert.equal((await request("inventory?status=current_stock&inventoryId=sold")).total, 1);
  assert.equal(db.prepare("SELECT sellingPrice FROM inventory WHERE id='sold'").pluck().get(), null);
});

test("repair, condition audit, 24-hour alert and cancellation preserve the actual machine and warehouse", async t => {
  const { db, request, start, read, change } = setup(t);
  db.exec("UPDATE sales_records SET status='cancelled' WHERE id='old'");
  await start("repair", {}, 409);
  db.exec("UPDATE sales_records SET status='completed' WHERE id='old'");
  const created = await read((await start("repair")).id);
  const received = await change(created, "receive", { condition: "外观完好" });
  db.prepare("UPDATE after_sale_records SET receivedAt=datetime('now','-25 hours') WHERE id=?").run(created.id);
  const overdue = await read(created.id);
  assert.ok(overdue.overdue);
  assert.equal((await request("alerts")).items.some(item => item.href.endsWith(created.id)), true);
  await change(received, "update_condition", { note: "旧版" }, 409);
  const checked = await change(overdue, "update_condition", { note: "核验无误" });
  assert.equal(checked.receivedCondition, "外观完好");
  const processing = await change(checked, "start_processing");
  await change(processing, "update_progress", {}, 400);
  const fixed = await change(processing, "update_progress", { processingNote: "已维修，待返还" });
  const done = await change(fixed, "repair_complete", { resolutionNote: "已取回" });
  assert.equal(done.stockStatus, "released");
  assert.equal(done.originalStatus, "sold");
  assert.equal((await request("alerts")).items.some(item => item.href.endsWith(created.id)), false);
  const reopened = await read((await start()).id);
  const saved = await change(await change(reopened, "receive"), "reserve_exchange", { replacementInventoryId: "b" });
  await change(saved, "cancel", {}, 400);
  const cancelled = await change(saved, "cancel", { originalReturnedToCustomer: true });
  assert.deepEqual([cancelled.status, cancelled.stockStatus, cancelled.originalStatus, cancelled.reservedReplacementId], ["cancelled", "released", "sold", null]);
});

test("an external machine cannot replace a customer device even with sales permission", async t => {
  const { start, status, read, preview, change, request } = setup(t);
  await status(apply(await preview(["a"]), "external", { locationType: "external", location: "外部", responsiblePerson: "经办人",
    businessCapabilities: { ...paused, sales: true } }));
  assert.equal((await request("sales?sn=SN-a")).items.length, 1);
  assert.equal((await request("after-sales?resource=replacements&sn=SN-a")).items.length, 0);
  const item = await change(await read((await start()).id), "receive");
  await change(item, "reserve_exchange", { replacementInventoryId: "a" }, 409);
});
