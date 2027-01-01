import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./inventory-actions-fixture.mjs";
import { cents, duration, shift } from "../src/modules/rentals/terms.ts";

const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const start = shift(today, -10);
const customer = { customerName: "体验租赁", customerPhone: "12345", customerAddress: "验收仓库", handlerUserId: "admin",
  salespersonName: "验收员", sourceType: "online", platformName: "体验平台", platformOrderNo: "TEST-115", paymentPlan: "prepaid" };
const line = (id, rent = 580, deposit = 1500) => ({ inventoryId: id, expectedSn: `SN-${id}`,
  expectedWarehouseId: id === "c" ? "warehouse_main" : "east", rentalTotalPrice: rent, deposit });
const receiving = { returnWarehouseId: "west", returnType: "直接收件", returnDate: shift(today, -1) };
const sale = { buyerName: "体验客户", buyoutSource: "门店", saleDate: today, sellingPrice: 4150.25,
  depositRefundAmount: 400, depositAppliedAmount: 1100, depositRetainedAmount: 0 };

function setup(t) {
  const base = fixture(t);
  const { request } = base;
  let id = 0;
  const detail = key => request(`rentals?resource=order-detail&orderKey=${encodeURIComponent(key)}`);
  const list = query => request(`rentals?resource=workspace&${query}`);
  const open = async (overrides = {}, expected = 201) => {
    const payload = { operationId: `create-${++id}`, ...customer, rentalType: "fixed", rentalStartDate: start,
      rentalEndDate: today, items: [line("a"), line("b")], ...overrides };
    const result = await request("rentals", "POST", payload, expected);
    if (expected !== 201) return result;
    assert.deepEqual(await request("rentals", "POST", payload, 201), result);
    return detail(result.orderKey);
  };
  const change = async (order, action, changes = {}, expected = 200) => {
    const payload = { action, orderKey: order.orderKey, expectedRevision: order.revision, operationId: `change-${++id}`, ...changes };
    const receipt = await request("rentals", "PATCH", payload, expected);
    if (expected !== 200) return receipt;
    assert.deepEqual(await request("rentals", "PATCH", payload), receipt);
    return detail(receipt.orderKey);
  };
  return { ...base, open, change, detail, list };
}

test("rental billing uses complete units, calendar anniversaries and exact cents", () => {
  assert.equal(duration("2024-01-31", "2024-02-29", "month"), 1);
  assert.equal(duration("2026-01-31", "2026-02-27", "month"), 0);
  assert.equal(duration("2026-01-31", "2026-03-30", "month"), 1);
  assert.equal(duration("2026-12-31", "2027-01-02", "day"), 2);
  assert.equal(cents("1.09"), 109);
  assert.equal(cents("-0.01"), -1);
  for (const raw of [null, NaN, 1.035, "2e5", " ", "--2", true, "999999999999999.99"]) assert.equal(cents(raw), null);
});

test("renting is atomic, verifies warehouse, operator and reservations, and retains per-device queries", async t => {
  const { db, request, open, list } = setup(t);
  for (const role of [null, "manager", "viewer"]) {
    for (const method of ["GET", "POST", "PATCH"]) await request("rentals", method, method === "GET" ? undefined : {}, role ? 403 : 401, role);
  }
  assert.deepEqual((await request("rentals?resource=stock&sn=SC-a&sn=SN-reserved")).items.map(item => item.id), ["a"]);
  await request("rentals?view=machines&settlement=receipts", "GET", undefined, 400);
  await request("rentals?resource=machine-detail&id=missing", "GET", undefined, 404);
  await request("rentals?resource=order-detail&orderKey=missing", "GET", undefined, 400);
  for (const fields of [{ handlerUserId: "missing" }, { salespersonName: "" }, { platformOrderNo: "" }, { paymentPlan: "postpaid" },
    { items: [line("a"), line("a")] }, { items: [line("a", 0)] }, { items: [line("a", 2.001)] }, { items: [line("a", 12, -1)] },
    { rentalType: "month", items: [{ ...line("a"), rentalUnitPrice: 500 }] }, { items: Array(101).fill(line("a")) }]) await open(fields, 400);
  await open({ items: [line("a"), line("reserved")] }, 409);
  await open({ items: [line("a"), { ...line("b"), expectedWarehouseId: "west" }] }, 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM rental_orders").pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM rental_records").pluck().get(), 0);
  const order = await open();
  assert.equal(order.settlement.paidAmount, 0);
  assert.equal(order.settlement.dueAmount, 1160);
  assert.equal((await request("inventory?status=renting")).total, 2);
  const filtered = await list("search=SN-b&due=today");
  assert.deepEqual([filtered.total, filtered.items[0].matchedCount, filtered.items[0].totalCount, filtered.items[0].machine.sn], [1,1,2,"SN-b"]);
  assert.equal((await list("search=TEST-115")).total, 1);
  const split = await list("view=machines&search=SC-b&pageSize=1&page=4");
  assert.deepEqual([split.total, split.page, split.items[0].machine.amount], [1,1,580]);
  const machine = await request(`rentals?resource=machine-detail&id=${split.items[0].machine.id}`);
  assert.equal(machine.revision, order.revision);
  assert.deepEqual(machine.machines.map(item => item.sn), ["SN-b"]);
  assert.ok(machine.events.every(event => event.rentalRecordId === machine.machines[0].id));
});

test("collection groups cover active leases, count whole orders before paging and never net refunds against debt", async t => {
  const { list, open, change, request } = setup(t);
  const empty = await list("collection=outstanding");
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.collections.outstanding, 0);
  await request("rentals?collection=invalid", "GET", undefined, 400);
  await request("rentals?view=machines&collection=paid", "GET", undefined, 400);
  const first = await open({ items: [line("a", 70.01), line("b", 140.04)], paymentPlan: "postpaid",
    collectionDate: shift(today, -1), rentalEndDate: shift(today, 10) });
  let partial = await change(first, "settlement_payment", { amount: 90.01, occurredOn: today });
  partial = await change(partial, "settlement_payment", { amount: 10.02, occurredOn: shift(today, -2) });
  const unpaid = await open({ items: [line("c", 45.01)], rentalEndDate: shift(today, -1) });
  const page = await list("pageSize=1&page=2");
  assert.equal(page.total, 2);
  assert.equal(page.items[0].orderKey, unpaid.orderKey);
  assert.deepEqual(page.collections, {
    counts: { all: 2, outstanding: 2, unpaid: 1, partially_paid: 1, paid: 0, refund_due: 0, unknown: 0, overdue: 1 },
    unconfirmed: 0, due: 255.06, paid: 100.03, outstanding: 155.03, overdue: 110.02, refund: 0,
  });
  const search = await list("search=SN-b&collection=partially_paid");
  assert.equal(search.items[0].matchedCount, 1);
  assert.equal(search.items[0].payments, undefined);
  assert.equal(search.collections.due, 210.05);
  assert.equal(search.items[0].settlement.paymentCount, 2);
  assert.equal(search.items[0].settlement.lastPaymentDate, today);
  const expanded = await list("showPayments=1&pageSize=1");
  assert.equal(expanded.items.length, 1);
  assert.deepEqual(expanded.items[0].payments.map(row => row.amount), [90.01,10.02]);
  assert.equal((await list("collection=overdue&status=renting")).items[0].orderKey, first.orderKey);
  assert.equal((await list("due=overdue&collection=unpaid")).items[0].orderKey, unpaid.orderKey);
  assert.equal((await list("settlement=receipts")).total, 0);
  assert.equal((await list("collection=paid")).collections.counts.unpaid, 1);
  const paid = await change(unpaid, "settlement_payment", { amount: 45.01 });
  assert.equal((await list("collection=paid")).collections.paid, 45.01);
  await change(paid, "settlement_adjustment", { amount: -14.99, note: "租金优惠" });
  const all = await list("");
  assert.equal(all.collections.refund, 14.99);
  assert.equal(all.collections.outstanding, 110.02);
  assert.equal((await list("collection=refund_due")).collections.paid, 45.01);
  assert.equal((await list("collection=outstanding")).collections.refund, 0);
  await change(partial, "settlement_reverse", { entryId: partial.entries[1].id, reason: "录入有误" });
  const reversed = await list("collection=partially_paid&showPayments=1");
  assert.deepEqual(reversed.items[0].payments.map(row => row.amount), [10.02]);
  assert.equal(reversed.items[0].settlement.lastPaymentDate, shift(today, -2));
  assert.equal(reversed.items[0].settlement.paymentCount, 1);
  assert.equal(reversed.collections.paid, 10.02);
  assert.equal(reversed.collections.overdue, 200.03);
});

test("single renewals, physical returns, mixed buyout and separate cancellation keep inventory and sales aligned", async t => {
  const { db, open, request, change, list } = setup(t);
  const order = await open();
  const [a,b] = order.machines;
  const extension = { rentalId: a.id, expectedPreviousEndDate: today, newEndDate: shift(today, 1), priceMode: "custom_total", totalAmount: 60 };
  await change(order, "renew", { ...extension, totalAmount: 0 }, 400);
  await change(order, "renew", { ...extension, depositDelta: 100 }, 400);
  await change(order, "renew", { ...extension, expectedPreviousEndDate: start }, 409);
  await change(order, "renew_batch", { items: [extension, extension] }, 400);
  const renewed = await change(order, "renew", extension);
  assert.equal(renewed.machines[0].periods.length, 2);
  assert.equal(renewed.machines[1].rentalEndDate, today);
  assert.equal(renewed.settlement.dueAmount, 1220);
  assert.equal((await list("due=soon&view=machines")).total, 1);
  await change(order, "return", { ...receiving, rentalId: a.id }, 409);
  await change(renewed, "return_order", { ...receiving, expectedRentalRecordIds: [b.id] }, 409);
  for (const invalid of [{ returnWarehouseId: "closed" }, { returnDate: shift(today,1) }, { returnDate: shift(start,-1) }]) {
    await change(renewed, "return", { rentalId: b.id, ...receiving, ...invalid }, 400);
  }
  const partial = await change(renewed, "return", { ...receiving, rentalId: b.id });
  assert.equal(partial.activeCount, 1);
  assert.equal(partial.settlement.status, "renting");
  const returned = (await request("inventory?status=current_stock&inventoryId=b")).items[0];
  assert.deepEqual([returned.warehouseId, returned.days], ["west",1]);
  await change(partial, "buyout", { ...sale, rentalId: a.id, depositAppliedAmount: 1 }, 400);
  const bought = await change(partial, "buyout", { ...sale, rentalId: a.id });
  const saleId = bought.machines[0].salesRecordId;
  assert.equal(bought.settlement.status, "ended");
  assert.equal(bought.settlement.paidAmount, 0);
  assert.equal(bought.settlement.unhandledDepositAmount, 1500);
  assert.equal((await list("status=closed")).total, 1);
  assert.equal((await list("status=purchased")).total, 0);
  assert.equal((await list("status=returned")).total, 0);
  assert.equal((await list("status=purchased&view=machines")).total, 1);
  const record = await request(`sales/records?id=${saleId}`);
  assert.deepEqual([record.order.amount,record.order.transactionType], [4150.25,"rental_buyout"]);
  assert.equal((await request("dashboard")).stats.salesAmount, 4150.25);
  await request("sales", "PATCH", { id: saleId, action: "cancel", operationId: "cancel-as-sale", reason: "撤销" }, 409);
  const reverted = await change(bought, "cancel_buyout", { rentalId: a.id, reason: "客户继续租用" });
  assert.equal(reverted.settlement.status, "renting");
  assert.equal(reverted.settlement.unhandledDepositAmount, 3000);
  assert.equal((await request("dashboard")).stats.salesAmount, 0);
  const second = await change(reverted, "buyout", { ...sale, rentalId: a.id });
  db.prepare("INSERT INTO inventory_movements(id,inventoryId,warehouseId,movementType,actorId) VALUES ('later','a','east','later','admin')").run();
  await change(second, "cancel_buyout", { rentalId: a.id, reason: "撤销" }, 409);
});

test("buyout with an after-sales history cannot silently return to renting", async t => {
  const { open, request, change, detail } = setup(t);
  const order = await open({ items: [line("a")] });
  const rentalId = order.machines[0].id;
  const bought = await change(order, "buyout", { ...sale, rentalId });
  const sold = (await request("after-sales?resource=sold&inventoryId=a")).items[0];
  const ticket = await request("after-sales", "POST", { operationId: "service-for-buyout", inventoryId: "a",
    expectedRevision: sold.revision, resolutionType: "repair", issueType: "屏幕故障", returnTrackingNo: "QA-1002" }, 201);
  await change(await detail(bought.orderKey), "cancel_buyout", { rentalId, reason: "已有售后" }, 409);
  const service = await request(`after-sales?id=${ticket.id}`);
  await request("after-sales", "PATCH", { id: service.id, action: "cancel", expectedRevision: service.revision,
    operationId: "cancel-unreceived", reason: "尚未寄出", note: "尚未寄出" });
  const after = await detail(bought.orderKey);
  assert.equal(after.machines[0].inventoryStatus, "sold");
  await change(after, "cancel_buyout", { rentalId, reason: "已有后续流水" }, 409);
});

test("settlement reverses old and new payments against the original ledger without losing deposit disposition", async t => {
  const { open, request, change, list } = setup(t);
  let order = await open({ items: [line("a",210,500)], paymentPlan: "postpaid", collectionDate: shift(today, -2) });
  const id = order.machines[0].id;
  assert.equal(order.settlement.collectionOverdue, true);
  assert.equal((await list("settlement=receipts")).total, 0);
  const deposit = { refundedAmount: 500 };
  await change(order, "settlement_deposit", deposit, 409);
  order = await change(order, "return_order", { ...receiving, expectedRentalRecordIds: [id] });
  await change(order, "settlement_deposit", { refundedAmount: 499 }, 400);
  await change(order, "settlement_deposit", { appliedToRentAmount: 500 }, 400);
  order = await change(order, "settlement_deposit", deposit);
  const depositEntry = order.entries[0].id;
  await change(order, "settlement_payment", { amount: 211 }, 409);
  order = await change(order, "settlement_payment", { amount: 100 });
  const paid = await change(order, "settlement_payment", { amount: 110, operationId: "last-payment" });
  assert.equal(paid.settlement.status, "completed");
  assert.ok(paid.settlement.completedAt);
  assert.equal((await list("settlement=completed")).total, 1);
  await change(order, "settlement_payment", { amount: 110 }, 409);
  await change(order, "settlement_payment", { amount: 85, operationId: "last-payment" }, 409);
  const reversal = { entryId: paid.entries[0].id, reason: "收款登记有误" };
  order = await change(paid, "settlement_reverse", reversal);
  assert.deepEqual([order.settlement.paidAmount,order.settlement.outstandingAmount,order.settlement.rentStatus,
    order.settlement.status,order.settlement.completedAt], [100,110,"partially_paid","ended",null]);
  for (const filter of ["receipts", "pending"]) assert.equal((await list(`settlement=${filter}`)).total, 1);
  assert.ok((await request("alerts")).items.some(item => decodeURIComponent(item.href).includes(order.orderKey)));
  await change(order, "settlement_reverse", reversal, 409);
  await change(order, "settlement_reverse", { entryId: order.entries[0].id, reason: "再次冲正" }, 409);
  order = await change(order, "settlement_reverse", { entryId: depositEntry, reason: "重做押金分配" });
  assert.equal(order.settlement.unhandledDepositAmount, 500);
  order = await change(order, "settlement_deposit", { appliedToRentAmount: 110, retainedAmount: 10, refundedAmount: 380, note: "损耗" });
  assert.equal(order.settlement.status, "completed");
  const collected = await list("collection=paid");
  assert.equal(collected.collections.paid, 210);
  assert.equal(collected.items[0].settlement.rentCreditAmount, 110);
  assert.equal(collected.items[0].settlement.paymentCount, 1);
  order = await change(order, "settlement_adjustment", { amount: -120, note: "优惠" });
  assert.equal(order.settlement.rentStatus, "refund_due");
  await change(order, "settlement_refund", { amount: 121, note: "超额" }, 400);
  order = await change(order, "settlement_refund", { amount: 120, note: "退还优惠" });
  assert.equal(order.settlement.status, "completed");
  const net = await list("showPayments=1&collection=paid");
  assert.deepEqual(net.items[0].payments.map(row => [row.kind, row.amount]), [["refund",120],["deposit",110],["payment",100]]);
  assert.equal(net.collections.paid, 90);
  await change(order, "settlement_reverse", { entryId: order.entries.find(row => row.kind === "payment" && !row.reversedAt).id, reason: "先冲收款" }, 409);
});

test("multi-period corrections preserve adjacency, renewal snapshots, single-machine scope and settled rent", async t => {
  const { open, change, request } = setup(t);
  const perDay = id => ({ ...line(id), rentalUnitPrice: 10.01 });
  const initial = await open({ rentalType: "day", items: [perDay("a")] });
  const id = initial.machines[0].id;
  assert.equal(initial.settlement.dueAmount, 100.1);
  const followUp = await change(initial, "exception", { rentalId: id, note: "约定延期取件" });
  const current = await change(followUp, "edit_order_info", { customerName: "新客户", platformOrderNo: "new-number" });
  assert.equal(current.customerName, "新客户");
  await open({ rentalOrderId: current.orderId, expectedRevision: initial.revision, rentalType: "day", items: [perDay("b")] },409);
  const appended = await open({ rentalOrderId: current.orderId, expectedRevision: current.revision, rentalType: "day", items: [perDay("b")] });
  assert.equal(appended.totalCount, 2);
  assert.equal(appended.customerName, "新客户");
  await change(appended,"return_order", { ...receiving, expectedRentalRecordIds: [id] },409);
  const extended = await change(appended, "renew_batch", { items: appended.machines.map(item => ({ rentalId: item.id, expectedPreviousEndDate: today,
    billingUnit: "day", priceMode: "original_unit", newEndDate: shift(today, 2), depositDelta: -100, depositChangeReason: "退还部分押金" })) });
  assert.equal(extended.settlement.dueAmount, 240.24);
  assert.equal(extended.settlement.depositAmount, 2800);
  const extra = await change(extended,"renew", { rentalId: id, expectedPreviousEndDate: shift(today,2), newEndDate: shift(today,3),
    billingUnit: "fixed", priceMode: "custom_total", totalAmount: 0, note: "免租一天" });
  const [first, second] = extra.machines[0].periods;
  const correction = (period, changes) => ({ rentalId: id, renewalId: period.renewalId, expected: period, changes });
  const amend = (order, items, status) => change(order, "correct_periods", { reason: "重新确认租期", items }, status);
  const boundary = correction(first, { endDate: shift(today,1) });
  await amend(extra, [boundary],400);
  await amend(extra, [correction({ ...second, totalAmount: 1 }, { unitPrice: 12 })],409);
  await amend(extra, [correction(second,{ totalAmount: 42 })],400);
  const corrected = await amend(extra,[boundary,correction(second,{ startDate: shift(today,2),unitPrice: 12 })]);
  assert.equal(corrected.machines[0].periods[0].duration, 11);
  assert.equal(corrected.machines[0].periods[1].duration, 1);
  assert.equal(corrected.machines[0].periods[1].priceMode, "custom_unit");
  assert.equal(corrected.machines[1].periods[0].duration, 10);
  assert.equal(corrected.settlement.dueAmount,242.23);
  const again = await amend(corrected,[correction(corrected.machines[0].periods[2], {totalAmount: 12.77})]);
  assert.equal(again.settlement.dueAmount,255);
  const paid = await change(again, "settlement_payment", { amount:255 });
  await amend(paid,[correction(paid.machines[0].periods[2], { totalAmount:10 })],409);
  const finished = await change(paid,"return_order", { ...receiving, expectedRentalRecordIds: paid.machines.map(item => item.id) });
  assert.equal(finished.activeCount,0);
  assert.equal(finished.returnedCount,2);
  assert.equal((await request("inventory?status=renting")).total,0);
  await open({ rentalOrderId: finished.orderId, expectedRevision: finished.revision, rentalType: "day", items: [perDay("c")] },409);
});

test("a historical single-machine lease retains its ID, renewals and timeline when a header is added", async t => {
  const { db, change, detail, list, request } = setup(t);
  db.prepare(`INSERT INTO rental_records(id,rentalNo,inventoryId,sn,brand,model,config,purchasePrice,customerName,customerPhone,
    customerAddress,rentalStartDate,rentalEndDate,rentalType,rentalUnitPrice,rentalDuration,rentalTotalPrice,deposit,createdBy)
    VALUES ('old','OLD-001','a','SN-a','联想','X1','16G',3200,'旧客户','123','旧地址',?,?,'daily',116,10,1160,3000,'admin')`).run(start,today);
  db.exec("UPDATE inventory SET status='renting', rentalRecordId='old' WHERE id='a'");
  const legacy = await detail("legacy:old");
  assert.equal(legacy.settlement.rentStatus,"unknown");
  const unknown = await list("collection=unknown");
  assert.equal(unknown.collections.unconfirmed, 1);
  assert.equal(unknown.collections.due, 0);
  assert.equal(unknown.collections.outstanding, 0);
  assert.equal(unknown.items[0].settlement.dueAmount, 1160);
  assert.equal((await list("collection=outstanding")).total, 0);
  assert.equal(legacy.rentalType,"day");
  const next = await change(legacy,"renew", { rentalId:"old", expectedPreviousEndDate:today, newEndDate:shift(today,1),
    priceMode:"custom_total", totalAmount:0, note:"免租一天" });
  const promoted = await change(next,"edit_order_info", { ...customer });
  assert.ok(promoted.orderKey.startsWith("order:"));
  assert.equal(promoted.machines[0].id,"old");
  assert.equal(promoted.machines[0].periods.length,2);
  assert.equal((await list("search=OLD-001")).total,1);
  await request("rentals?resource=order-detail&orderKey=legacy:old","GET",undefined,404);
  const plan = await change(promoted,"settlement_terms", { paymentPlan:"prepaid" });
  await change(plan,"settlement_reverse", { entryId:plan.entries[0].id,reason:"无效冲正" },409);
  db.prepare(`INSERT INTO rental_settlement_entries(id,rentalOrderId,kind,amountCents,occurredOn,operationId,requestData,actorId,createdAt)
    VALUES ('previous',?,'payment',116000,?,'prior','{}','admin',datetime('now'))`).run(plan.orderId,today);
  const previous = await detail(plan.orderKey);
  assert.equal(previous.settlement.rentStatus,"paid");
  const reversed = await change(previous,"settlement_reverse", { entryId:"previous", reason:"核销原流水" });
  assert.deepEqual([reversed.settlement.paidAmount,reversed.settlement.outstandingAmount,reversed.settlement.rentStatus,
    reversed.settlement.depositAmount,reversed.settlement.status],[0,1160,"unpaid",3000,"renting"]);
});
