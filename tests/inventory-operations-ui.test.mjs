import assert from "node:assert/strict";
import test from "node:test";
import { loadApi } from "./auth-loader.mjs";

const load = loadApi();
const { createBackdropGesture } = load("@/components/business/dialog-events");
const {
  availableActions, canRestore, editChanges, editIssue, editPayload, hasInventoryChanges, inventoryPermissions, nextStatus,
  operationBody, sameDevices, stockPermissions, statusIssue, statusPayload, transferIssue, transferReceiptAddress,
} = load("@/components/business/inventory-operations");
const { changeSelection, inventoryHref } = load("@/components/business/inventory-view");
const { visitPage } = load("@/components/original-home/work-pages");

const ordinary = { id: "inventory-a", sn: "A", itemNumber: "SC-1028", currentStatusRecordId: null, revision: "r1" };
const external = { id: "inventory-b", sn: "B", itemNumber: "SC-1082", currentStatusRecordId: "status-b", revision: "r2" };
const reserved = { id: "inventory-c", sn: "C", reason: "换货预留 SH-0321" };
const definition = { id: "d", name: "外借测试", revision: "definition-1", isActive: true, allowStockOperations: false };
const draft = {
  targetType: "custom", definitionId: "d", locationType: "external", location: "维修点", responsiblePerson: "保管员",
  businessCapabilities: { ...stockPermissions(false), transfers: true }, expectedReturnDate: "2028-02-29", reason: "",
  remark: "  已核实  ", resultNote: "结束试用", confirmedReturned: false,
};
const preview = { eligible: [ordinary, external], blocked: [reserved], definitions: [definition] };

test("status preview submits only approved internal IDs with their original records and revisions", () => {
  assert.equal(statusIssue(preview, draft, false), "");
  const request = statusPayload(preview, draft, false);
  assert.equal(request.action, "apply");
  assert.deepEqual(request.inventoryIds, [ordinary.id, external.id]);
  assert.deepEqual(request.revisions, { "inventory-a": "r1", "inventory-b": "r2" });
  assert.deepEqual(request.expectedRecordIds, { "inventory-a": null, "inventory-b": "status-b" });
  assert.deepEqual(request.expectedDefinition, definition);
  assert.equal(request.remark, "已核实");
  assert.deepEqual(request.businessCapabilities, { sales: false, rentals: false, transfers: true, supplierReturns: false });
  const selected = [external.id, reserved.id, ordinary.id];
  assert.deepEqual(changeSelection(selected, request.inventoryIds, false), [reserved.id]);
  assert.equal(sameDevices(selected, [ordinary.id, external.id, external.id]), false);
  assert.equal(sameDevices(selected, ["SC-1028", "SC-1082", "SC-1252"]), false);
  assert.equal(sameDevices(selected, selected.toReversed()), true);
});

test("status validation covers the full preview, external custody, custom transitions and definition changes", () => {
  const hundred = Array.from({ length: 100 }, (_, index) => ({ ...ordinary, id: String(index) }));
  assert.equal(statusIssue({ ...preview, eligible: hundred, blocked: [] }, draft, false), "");
  assert.match(statusIssue({ ...preview, eligible: hundred }, draft, false), /100/);
  assert.match(statusIssue(preview, { ...draft, responsiblePerson: " " }, false), /保管方/);
  assert.match(statusIssue(preview, { ...draft, location: "" }, false), /地点/);
  assert.match(statusIssue(preview, { ...draft, expectedReturnDate: "2026-02-29" }, false), /日期|归还日/);
  assert.match(statusIssue(preview, { ...draft, resultNote: "" }, false), /处理结果/);
  assert.match(statusIssue({ ...preview, definitions: [{ ...definition, isActive: false }] }, draft, false), /启用/);
  assert.equal(statusIssue({ ...preview, eligible: [ordinary] }, { ...draft, resultNote: "", businessCapabilities: stockPermissions(false) }, false), "");
});

test("restore requires confirmed physical return, and undo links each machine to the previewed movement", () => {
  const custom = { ...preview, eligible: [external] };
  assert.equal(canRestore(preview.eligible), false);
  assert.equal(canRestore(custom.eligible), true);
  const restore = { ...draft, targetType: "warehouse", confirmedReturned: true };
  assert.match(statusIssue(preview, restore, false), /自定义/);
  assert.match(statusIssue(custom, { ...restore, confirmedReturned: false }, false), /管理仓/);
  assert.equal(statusIssue(custom, restore, false), "");
  const request = statusPayload(custom, restore, false);
  assert.equal(request.confirmedReturned, true);
  assert.ok(!("expectedDefinition" in request));
  assert.match(statusIssue(custom, draft, true), /流水/);
  const undoable = { ...preview, eligible: [{ ...external, undoMovementId: "event-id" }] };
  assert.match(statusIssue(undoable, { ...draft, resultNote: "" }, true), /原因/);
  const undo = statusPayload(undoable, draft, true);
  assert.equal(undo.action, "undo");
  assert.deepEqual(undo.movementIds, { [external.id]: "event-id" });
});

test("edit submit keeps unrelated fields out, preserves an explicit clear, and checks asset baselines", () => {
  const data = {
    inventoryId: ordinary.id, revision: ordinary.revision, canEdit: true, canChangeAsset: true, lockedFields: [],
    fields: { sn: ordinary.sn, productType: "笔记本电脑", brand: "联想", model: "X1", year: 2024,
      ram: "8GB", storage: "512GB", purchasePrice: 5100, remark: "旧备注", touchScreen: true },
  };
  const changes = editChanges(data, { remark: "  ", year: "", purchasePrice: "5100.00", touchScreen: "否" }, false);
  assert.deepEqual(changes, { remark: "", year: null, touchScreen: false });
  assert.deepEqual(editPayload(data, changes, false), { inventoryId: ordinary.id, expectedSn: ordinary.sn, expectedRevision: "r1", fields: changes });
  assert.match(editIssue(data, { productType: "手机" }, false), /容量和颜色/);
  assert.match(editIssue(data, editChanges(data, { purchasePrice: "" }, false), false), /采购价/);
  assert.match(editIssue(data, { year: 2110 }, false), /年份/);
  assert.match(editIssue({ ...data, lockedFields: ["sn"] }, { sn: "new" }, false), /锁定/);
  const asset = editChanges(data, { ram: " 16GB ", sn: "OTHER", remark: "test" }, true);
  assert.deepEqual(editPayload(data, asset, true), {
    inventoryId: ordinary.id, expectedRevision: "r1", expectedRam: "8GB", expectedStorage: "512GB", ram: "16GB",
  });
  assert.match(editIssue(data, { storage: "" }, true), /规格/);
  assert.match(editIssue({ ...data, canChangeAsset: false, assetBlockedReason: "占用" }, asset, true), /占用/);
  assert.deepEqual(editChanges({ ...data, fields: { ...data.fields, purchasePrice: undefined } }, { purchasePrice: "50" }, false), {});
});

function transferPreview(count, warehouses) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: `device-${index}`, eligible: true, revision: `v${index}`, sourceWarehouseId: `source-${index % warehouses}`,
  }));
  const batches = Array.from({ length: warehouses }, (_, index) => {
    const sourceWarehouseId = `source-${index}`;
    return { sourceWarehouseId, inventoryIds: items.filter(row => row.sourceWarehouseId === sourceWarehouseId).map(row => row.id) };
  });
  const revisions = Object.fromEntries(items.map(row => [row.id, row.revision]));
  return { batches, items, count, revisions, targets: [{ id: "target" }, { id: "source-1" }] };
}

test("transfer preflight requires complete authorized sources, revisions, explicit removal of blocked machines and a distinct target", () => {
  const check = (value, target = "target") => transferIssue(value.items.map(row => row.id), value, target);
  assert.equal(check(transferPreview(2, 2)), "");
  assert.equal(check(transferPreview(200, 50)), "");
  assert.match(check(transferPreview(201, 50)), /200/);
  assert.match(check(transferPreview(51, 51)), /50/);
  assert.match(check(transferPreview(2, 2), "source-1"), /不同/);
  const data = transferPreview(3, 2);
  data.items[1].eligible = false;
  data.items[2].eligible = false;
  assert.match(check(data), /2 台不可调拨/);
  assert.equal(check(transferPreview(1, 1)), "");
  const stale = transferPreview(2, 2);
  stale.revisions["device-0"] = "old";
  assert.match(check(stale), /版本/);
  const missing = transferPreview(2, 2);
  missing.batches.pop();
  assert.match(check(missing), /来源仓/);
});

test("inventory and transfer action availability follows role, permissions and server-authorized transitions", () => {
  const admin = { role: "admin", canViewInventory: true, canEditInventory: false, isSystemAccount: false };
  assert.deepEqual(inventoryPermissions(admin), { admin: true, transfer: true, edit: false, asset: false });
  assert.equal(inventoryPermissions({ ...admin, isSystemAccount: true }).asset, true);
  assert.equal(inventoryPermissions({ ...admin, canViewInventory: false }).admin, false);
  assert.deepEqual(inventoryPermissions({ ...admin, role: "viewer", canEditInventory: true }), { admin: false, transfer: false, edit: false, asset: false });
  assert.deepEqual(inventoryPermissions({ ...admin, role: "warehouse_manager", canEditInventory: true }), { admin: false, transfer: true, edit: true, asset: false });
  const base = { itemCount: 1, items: [ordinary], status: "pending", revision: "1", actions: Object.keys(nextStatus) };
  assert.deepEqual(availableActions(base, false), []);
  assert.deepEqual(availableActions(base, true), ["approve", "reject", "cancel"]);
  assert.deepEqual(availableActions({ ...base, actions: ["approve"] }, true), ["approve"]);
  assert.deepEqual(availableActions({ ...base, status: nextStatus.approve }, true), ["start_transit", "cancel"]);
  assert.deepEqual(availableActions({ ...base, status: nextStatus.start_transit }, true), ["complete"]);
  for (const status of [nextStatus.complete, nextStatus.reject, nextStatus.cancel]) assert.deepEqual(availableActions({ ...base, status }, true), []);
});

test("an interrupted write reuses its exact serialized body, and a new action gets a fresh key", () => {
  const payload = statusPayload(preview, draft, false);
  const pending = operationBody(payload, "");
  assert.ok(JSON.parse(pending).operationId);
  assert.equal(operationBody({ ...payload, inventoryIds: [] }, pending), pending);
  assert.notEqual(operationBody(payload, ""), pending);
});

test("stock work pages retain unfinished edits and clear dirty state only after a verified receipt", () => {
  for (const kind of ["status", "undo", "transfer", "edit", "asset"]) {
    const operation = { kind, ids: [ordinary.id] };
    assert.equal(hasInventoryChanges(operation), true);
    assert.equal(hasInventoryChanges({ ...operation, completed: false }), true);
    assert.equal(hasInventoryChanges({ ...operation, completed: true }), false);
    assert.equal(hasInventoryChanges({ kind, ids: [external.id] }), true);
  }
  assert.equal(hasInventoryChanges(), false);
  assert.equal(hasInventoryChanges({ kind: "history", ids: [external.id] }), false);
  assert.equal(hasInventoryChanges({ kind: "directory", ids: [] }), false);
  assert.equal(hasInventoryChanges({ kind: "directory", ids: [], editing: true }), true);
});

test("following a transfer receipt preserves list filters, unresolved stock selection and explicit pauses", () => {
  const params = new URLSearchParams("status=all&warehouseId=w1&page=2&customStatusId=a&customStatusId=b&inventoryId=inventory-a");
  const href = inventoryHref(params);
  assert.equal(href, "/inventory?status=all&warehouseId=w1&page=2&customStatusId=a&customStatusId=b");
  const target = { id: "transfer", entry: "transfer", title: "调拨", href: transferReceiptAddress(undefined, "order/1") };
  assert.equal(target.href, "/inventory?view=transfers&transferId=order%2F1");
  const list = { href, id: "inventory", entry: "devices", title: "清单", position: 0, mounted: true, dirty: false };
  const selected = changeSelection([ordinary.id, reserved.id], [ordinary.id], false);
  const opened = visitPage({ current: list.id, pages: [list] }, target);
  assert.equal(opened.pages[1].href, href);
  assert.equal(opened.pages[1].dirty, false);
  assert.deepEqual(selected, [reserved.id]);
  const paused = visitPage({ current: list.id, pages: [{ ...list, paused: true }] }, target);
  assert.equal(paused.pages[1].paused, true);
  const create = "/inventory?view=transfers&status=pending&search=SN1&page=3&transferId=new&ids=a,b";
  assert.equal(transferReceiptAddress(create, "order2"), "/inventory?view=transfers&status=pending&search=SN1&page=3&transferId=order2");
});

test("an input drag ending outside a dialog cannot dismiss it through the synthesized click", () => {
  const backdrop = createBackdropGesture();
  const dialog = { getBoundingClientRect: () => ({ left: 230, top: 40, right: 1030, bottom: 680 }) };
  const outside = { pointerId: 1, button: 0, currentTarget: dialog, target: dialog, clientX: 180, clientY: 156 };
  const field = { ...outside, target: { tagName: "INPUT" }, clientX: 395 };
  function click(start, end, target = outside) {
    backdrop.onPointerDown(start);
    backdrop.onPointerUp(end);
    return backdrop.isClick(target);
  }
  assert.equal(click(field, outside), false);
  assert.equal(click(outside, field), false);
  assert.equal(click(outside, { ...outside, pointerId: 2 }), false);
  backdrop.onPointerDown(outside);
  backdrop.onPointerCancel();
  backdrop.onPointerUp(outside);
  assert.equal(backdrop.isClick(outside), false);
  for (const change of [{ clientX: 232 }, { button: 2 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
    const event = { ...outside, ...change };
    assert.equal(click(event, outside), false);
    assert.equal(click(outside, event), false);
    assert.equal(click(outside, outside, event), false);
  }
  assert.equal(click(outside, outside), true);
  assert.equal(backdrop.isClick(outside), false);
});
