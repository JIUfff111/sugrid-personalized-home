import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { sessionFixture } from "./session-fixture.mjs";

const create = (call, name = "每日工单", fields = {}) => call("workbooks", "POST", { category: "daily", name, ...fields }, 201);
const getCell = (book, row = 0, col = 0) => book.snapshot.sheets[book.snapshot.sheetOrder[0]].cellData[row]?.[col];
const daily = "workbooks?category=daily";

async function setup(t) {
  const fixture = sessionFixture(t);
  fixture.db.exec("INSERT INTO user_workbook_permissions VALUES ('viewer','daily','edit',0)");
  const admin = fixture.login("admin");
  const book = await create(fixture.call);
  const path = "workbooks/" + book.id;
  const point = { sheetId: book.snapshot.sheetOrder[0], row: 0, col: 0, pageId: randomUUID(), baseVersion: 1 };
  const cell = (body, code) => fixture.call(path + "/collaboration", "POST", { ...point, ...body }, code);
  return { ...fixture, admin, book, path, point, cell };
}

test("workbook directory and tab titles reauthorise each category and recycle action", async t => {
  const { call, login, selectSession, db } = sessionFixture(t);
  await call(daily, "GET", undefined, 401);
  const admin = login("admin");
  const operationId = randomUUID();
  const book = await create(call, "清单 AB", { operationId });
  assert.equal((await create(call, "清单 AB", { operationId })).id, book.id);
  await call("workbooks", "POST", { category: "daily", name: "改名", operationId }, 409);
  const other = await create(call, "售后", { category: "after-sales" });
  assert.equal((await call(daily + "&q=ab&page=40")).total, 1);
  assert.equal((await call(daily + "&q=无")).items.length, 0);
  const path = "workbooks/" + book.id;
  login("viewer");
  await call(path, "GET", undefined, 404);
  db.exec("INSERT INTO user_workbook_permissions VALUES ('viewer','daily','read',0)");
  assert.deepEqual(await call("workbooks?id=" + book.id + "&id=" + other.id), [{ id: book.id, category: "daily", name: book.name }]);
  assert.equal((await call(path)).permissions.access, "read");
  await call(path + "/export", "GET", undefined, 403);
  await call(path + "/lock", "POST", {}, 403);
  await call(path, "PATCH", { name: "覆盖" }, 403);
  await call(daily + "&deleted=1", "GET", undefined, 403);
  db.exec("UPDATE user_workbook_permissions SET access='edit'");
  const renamed = await call(path, "PATCH", { name: "已修改", expectedRevision: book.updatedAt });
  assert.equal(renamed.name, "已修改");
  await call(path, "DELETE", {}, 403);
  selectSession(admin);
  await call(path, "DELETE", { expectedRevision: book.updatedAt }, 409);
  const remove = { operationId: randomUUID(), expectedRevision: renamed.updatedAt };
  const deleted = await call(path, "DELETE", remove);
  assert.ok(deleted.deletedAt);
  assert.deepEqual(await call(path, "DELETE", remove), deleted);
  await call(path, "GET", undefined, 404);
  assert.equal((await call(daily + "&deleted=1")).items[0].id, book.id);
  await call(path + "/restore", "POST", { expectedRevision: deleted.updatedAt });
  assert.equal((await call(path)).snapshot.name, renamed.name);
  assert.equal((await call(path + "/history")).items.length, 1);
});

test("two editors claim independent cells, reject stale edits, and replay one lost acknowledgement exactly once", async t => {
  const { call, login, selectSession, admin, db, path, point, cell } = await setup(t);
  const a = await cell({ action: "claim" });
  const submit = { action: "commit", operationId: randomUUID(), value: "000701", lockToken: a.lockToken };
  const viewer = login("viewer");
  const pageId = randomUUID();
  await cell({ action: "claim", pageId }, 409);
  await cell({ ...submit, pageId }, 409);
  await cell({ action: "save-cell", pageId, operationId: randomUUID(), value: 10 }, 409);
  assert.equal((await cell({ action: "release", lockToken: a.lockToken })).released, false);
  const b = await cell({ action: "claim", row: 1, pageId });
  const status = await call(path + "/collaboration?since=1&pageId=" + pageId);
  assert.equal(status.locks.length, 2);
  assert.equal(status.locks.filter(x => x.mine).length, 1);
  assert.doesNotMatch(JSON.stringify(status), /tokenHash|sessionId|lockToken/);
  await call(path + "/lock", "POST", {}, 409);
  await cell({ ...submit, pageId, row: 1, value: 0, operationId: randomUUID(), lockToken: b.lockToken });
  selectSession(admin);
  await call(path, "DELETE", {}, 409);
  await cell({ action: "renew", lockToken: a.lockToken });
  const first = await cell(submit);
  assert.equal(first.change.version, 3);
  assert.deepEqual(await cell(submit), first);
  await cell({ ...submit, value: "不同内容" }, 409);
  await cell({ action: "claim", baseVersion: 2 }, 409);
  const delta = await call(path + "/collaboration?since=1");
  assert.deepEqual(delta.changes.map(c => c.cell.v), [0, "000701"]);
  assert.equal(delta.requiresReload, false);
  const read = await call(path);
  assert.equal(getCell(read).t, 4);
  assert.equal(getCell(read, 1).v, 0);
  selectSession(viewer);
  await cell(submit, 409);
  const c = await cell({ ...point, action: "claim", baseVersion: 3, row: 2 });
  db.exec("UPDATE user_workbook_permissions SET access='read'");
  await cell({ ...submit, operationId: randomUUID(), lockToken: c.lockToken, row: 2 }, 403);
  selectSession(admin);
  await call(path + "/lock", "POST", {});
  assert.equal(db.prepare("SELECT COUNT(*) FROM workbook_cell_leases").pluck().get(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM workbook_cell_changes").pluck().get(), 2);
});

test("a suspended page can reclaim an expired cell only when nobody else changed or owns it", async t => {
  const { db, cell, login, selectSession, admin, path, call } = await setup(t);
  const expire = () => db.exec("UPDATE workbook_cell_leases SET expiresAt='2000-01-01'");
  const initial = await cell({ action: "claim" });
  expire();
  const reclaimed = await cell({ action: "claim" });
  assert.notEqual(reclaimed.lockToken, initial.lockToken);
  const renewed = await cell({ action: "renew", lockToken: reclaimed.lockToken });
  assert.ok(Date.parse(renewed.expiresAt) > Date.now());
  await cell({ action: "commit", value: "000026", operationId: randomUUID(), lockToken: reclaimed.lockToken });
  await cell({ action: "claim", baseVersion: 2 });
  expire();
  const other = login("viewer");
  const pageId = randomUUID();
  const lock = await cell({ action: "claim", pageId, baseVersion: 2 });
  selectSession(admin);
  await cell({ action: "claim", baseVersion: 2 }, 409);
  selectSession(other);
  await cell({ action: "commit", pageId, baseVersion: 2, value: "000027", operationId: randomUUID(), lockToken: lock.lockToken });
  selectSession(admin);
  await cell({ action: "claim", baseVersion: 2 }, 409);
  assert.equal(getCell(await call(path)).v, "000027");
});

test("history materialises a compacted cell revision, preserves the current head and rolls back on gaps", async t => {
  const { db, call, path, book, cell } = await setup(t);
  for (const [index, value] of ["第一台", "第二台", "第三台"].entries()) {
    await cell({ action: "save-cell", operationId: randomUUID(), value, baseVersion: index + 1 });
  }
  const checkpoints = () => db.prepare("SELECT version FROM workbook_versions ORDER BY version").pluck().all();
  assert.deepEqual(checkpoints(), [1, 4]);
  assert.deepEqual((await call(path + "/history")).items.map(v => v.version), [4, 3, 2, 1]);
  await call(path + "/history", "POST", { version: 2, expectedVersion: 4 }, 409);
  const lease = await call(path + "/lock", "POST", { expectedVersion: 4 });
  const restore = { version: 2, expectedVersion: 4, lockToken: lease.token, operationId: randomUUID() };
  const restored = await call(path + "/history", "POST", restore);
  assert.equal(restored.version, 5);
  assert.equal(getCell(restored).v, "第一台");
  assert.equal((await call(path + "/history", "POST", restore)).version, 5);
  assert.deepEqual(checkpoints(), [1, 2, 4, 5]);
  assert.equal((await call(path + "/history")).items[0].restoredFromVersion, 2);
  const state = await call(path + "/collaboration?since=4");
  assert.ok(state.requiresReload);
  assert.equal(state.structuralVersion, 5);
  db.prepare("DELETE FROM workbook_cell_changes WHERE workbookId=? AND version=3").run(book.id);
  await call(path + "/history", "POST", { ...restore, version: 3, expectedVersion: 5, operationId: randomUUID() }, 409);
  assert.equal((await call(path)).version, 5);
});

test("whole-sheet lease guards versions, sessions, expiry, and read-only cross-account refresh", async t => {
  const { db, call, path, cell, login, admin, selectSession, book } = await setup(t);
  const lock = path + "/lock";
  const { token } = await call(lock, "POST", {});
  const snapshot = book.snapshot;
  snapshot.sheets[snapshot.sheetOrder[0]].cellData = { 0: { 0: { f: "=1+1", v: 2, t: 2 } } };
  const payload = { version: 1, snapshot, lockToken: token, operationId: randomUUID() };
  login("admin", "Edge");
  assert.equal((await call(lock)).lock.owner, "same-account");
  await call(path, "PUT", payload, 409);
  await cell({ action: "claim" }, 409);
  await call(path, "PATCH", { name: "新名称" }, 409);
  await call(lock, "POST", {}, 409);
  assert.equal((await call(lock, "DELETE", { lockToken: token })).released, false);
  selectSession(admin);
  assert.equal((await call(lock, "POST", { lockToken: token })).token, token);
  assert.equal((await call(path, "PUT", payload)).version, 2);
  assert.equal((await call(path, "PUT", payload)).version, 2);
  const copy = structuredClone(snapshot);
  copy.sheets[copy.sheetOrder[0]].cellData[1] = { 0: { v: "未保存的副本" } };
  const response = await call(path + "/export", "POST", { snapshot: copy });
  const local = await new ExcelJS.Workbook().xlsx.load(await response.arrayBuffer());
  assert.equal(local.worksheets[0].getCell("A2").value, "未保存的副本");
  assert.equal(getCell(await call(path), 1), undefined);
  await call(path, "PUT", { ...payload, operationId: randomUUID() }, 409);
  db.exec("UPDATE workbook_edit_leases SET expiresAt='2000-01-01'");
  await call(path, "PUT", { ...payload, version: 2, operationId: randomUUID() }, 409);
  await cell({ action: "claim", baseVersion: 2 }, 422);
  const editor = login("viewer");
  const second = await call(lock, "POST", {});
  await call(path + "/history", "POST", { version: 1, expectedVersion: 2, lockToken: second.token }, 403);
  db.exec("UPDATE sessions SET revokedAt='2026-12-29' WHERE userId='viewer'");
  selectSession(editor);
  await call(lock, "POST", { lockToken: second.token }, 401);
  selectSession(admin);
  assert.equal((await call(lock)).lock, null);
  assert.equal(getCell(await call(path)).f, "=1+1");
});

test("snapshot validation covers protected ranges, sparse dimensions, invalid values and overlapping merges", async t => {
  const { call, path, point, book, cell, db } = await setup(t);
  const { sheetId } = point;
  const snapshot = book.snapshot;
  const box = { startRow: 0, endRow: 1, startColumn: 0, endColumn: 2 };
  for (const changes of [{ columnCount: 513 }, { rowCount: 50_001 }, { mergeData: [box, box] }, { cellData: { 1000: {} } },
    { cellData: { 0: { 1: { v: ["x"] } } } }, { cellData: { 0: { 0: { v: "x".repeat(32768) } } } }]) {
    const raw = structuredClone(snapshot);
    Object.assign(raw.sheets[sheetId], changes);
    await call("workbooks", "POST", { name: "错误测试", category: "daily", snapshot: raw }, 400);
  }
  snapshot.resources = [{ name: "SHEET_RANGE_PROTECTION_PLUGIN", data: JSON.stringify({ [sheetId]: [{ ranges: [box] }] }) }];
  const { token } = await call(path + "/lock", "POST", {});
  await call(path, "PUT", { version: 1, lockToken: token, snapshot });
  await call(path + "/lock", "DELETE", { lockToken: token });
  await cell({ action: "claim", baseVersion: 2 }, 422);
  await cell({ action: "claim", row: 2, baseVersion: 2 });
  assert.equal(db.prepare("SELECT count(*) FROM workbooks").pluck().get(), 1);
});

function upload(bytes, name = "设备表.xlsx") {
  const fields = new FormData();
  fields.append("category", "after-sales");
  fields.append("file", new File([bytes], name));
  fields.append("operationId", randomUUID());
  return fields;
}

test("Excel imports keep original bytes, types, number formats, merged and frozen ranges and two independent sheets", async t => {
  const { login, call, db } = sessionFixture(t);
  login("admin");
  const source = new ExcelJS.Workbook();
  source.properties.date1904 = true;
  const sheet = source.addWorksheet("型号");
  sheet.addRow(["编号", "数量", "金额", "首次入库日", "复检通过"]);
  sheet.addRow(["000023", 2, { formula: "B2*3000", result: 6000 }, new Date("2026-12-04T00:00:00Z"), false]);
  sheet.getCell("A1").font = { bold: true, color: { argb: "FF123456" } };
  sheet.getCell("D2").numFmt = "yyyy-mm-dd";
  sheet.views = [{ state: "frozen", xSplit: 1, ySplit: 1 }];
  sheet.autoFilter = "A1:E2";
  sheet.mergeCells("A4:C4");
  sheet.getCell("A4").value = "合计";
  source.addWorksheet("备注").getCell("A1").value = "第二张";
  const bytes = Buffer.from(await source.xlsx.writeBuffer());
  const data = upload(bytes);
  const { workbook } = await call("workbooks", "POST", data, 201);
  assert.equal((await call("workbooks", "POST", data, 201)).workbook.id, workbook.id);
  assert.equal(workbook.category, "after-sales");
  assert.equal(workbook.snapshot.sheetOrder.length, 2);
  assert.equal(getCell(workbook, 1, 0).v, "000023");
  assert.equal(getCell(workbook, 1, 2).f, "=B2*3000");
  const path = "workbooks/" + workbook.id;
  assert.equal((await call(path + "/history")).items[0].reason, "import");
  assert.deepEqual(Buffer.from(await (await call(path + "/original")).arrayBuffer()), bytes);
  const download = await call(path + "/export");
  const output = await new ExcelJS.Workbook().xlsx.load(await download.arrayBuffer());
  const restored = output.getWorksheet("型号");
  assert.equal(restored.getCell("A1").font.bold, true);
  assert.equal(restored.getCell("A1").font.color.argb, "FF123456");
  assert.equal(restored.getCell("C2").formula, "B2*3000");
  assert.equal(restored.getCell("D2").value.toISOString(), "2026-12-04T00:00:00.000Z");
  assert.equal(restored.getCell("E2").value, false);
  assert.equal(restored.views[0].ySplit, 1);
  assert.equal(restored.autoFilter, "A1:E2");
  assert.equal(restored.getCell("C4").value, "合计");
  assert.equal(output.worksheets[1].getCell("A1").value, "第二张");
  db.exec("INSERT INTO user_workbook_permissions VALUES ('viewer','after-sales','read',0)");
  login("viewer");
  await call(path + "/original", "GET", undefined, 403);
  await call(path + "/export", "GET", undefined, 403);
  db.exec("UPDATE user_workbook_permissions SET canDownload=1");
  await call(path + "/original");
  await call(path + "/export");
});

test("invalid imports are rejected before creating an entry or an original file", async t => {
  const { db, login, call } = sessionFixture(t);
  login("admin");
  await call("workbooks", "POST", upload("abc", "file.xls"), 400);
  await call("workbooks", "POST", upload("abc"), 400);
  const archive = new JSZip();
  archive.file("xl/workbook.xml", "<workbook/>");
  archive.file("xl/worksheets/sheet1.xml", '<worksheet><mergeCell ref="A1:XFD1048576"/></worksheet>');
  await call("workbooks", "POST", upload(await archive.generateAsync({ type: "nodebuffer" })), 413);
  assert.equal(db.prepare("SELECT COUNT(*) FROM workbooks").pluck().get(), 0);
});

test("grid labels and applied remote edits preserve serials, active formulas, and immutable original snapshots", async t => {
  const { load, book, point } = await setup(t);
  const { address, parseAddress } = load("@/modules/workbooks/model");
  const { enteredValue, displayValue, changedSnapshot, searchCells } = load("@/components/business/workbooks/grid-model");
  for (const value of ["001235", "12345678901234567", "SC-1028", "1e12"]) assert.equal(enteredValue(value, null), value);
  assert.equal(enteredValue("145.99", null), 145.99);
  assert.equal(enteredValue("", { v: 0 }), null);
  assert.equal(enteredValue("FALSE", null), false);
  assert.equal(enteredValue("25", { v: "SN", t: 4 }), "25");
  assert.equal(enteredValue("'123", null), "123");
  assert.equal(address({ row: 49999, col: 511 }), "SR50000");
  assert.deepEqual(parseAddress("$AA$31"), { row: 30, col: 26 });
  const { sheetId } = point;
  book.snapshot.sheets[sheetId].cellData = { 0: { 1: { f: "=A1", v: "旧值" } } };
  const changed = changedSnapshot(book.snapshot, [{ ...point, version: 2, cell: { v: "SC-1229" } }]);
  assert.equal(displayValue(changed, point, false), "SC-1229");
  assert.deepEqual(searchCells(changed, "sc-"), [{ sheetId, row: 0, col: 0 }]);
  assert.equal(changed.sheets[sheetId].cellData[0][1].v, undefined);
  assert.equal(book.snapshot.sheets[sheetId].cellData[0][1].v, "旧值");
});
