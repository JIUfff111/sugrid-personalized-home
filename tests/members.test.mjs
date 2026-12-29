import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sessionFixture } from "./session-fixture.mjs";

const none = { access: "none", canDownload: false };
const read = { access: "read", canDownload: false };
const edit = { access: "edit", canDownload: true };
const both = { daily: edit, "after-sales": edit };

function safe(data) {
  assert.doesNotMatch(JSON.stringify(data), /password|tokenHash|scrypt\$/i);
  return data;
}

test("approval uses active warehouses, matches names, rejects stale forms, and protects own and built-in accounts", async t => {
  const { call, login, db, selectSession } = sessionFixture(t);
  const input = { username: "branch-one", password: randomUUID(), realName: "仓管" };
  const { user: pending } = await call("auth/register", "POST", input, 201);
  const id = pending.id;
  await call("users", "GET", undefined, 401);
  login("viewer");
  await call("users", "GET", undefined, 403);
  await call("users", "POST", input, 403);
  const admin = login("admin");
  const all = safe(await call("users"));
  assert.equal(all.pending, 1);
  assert.equal(all.users.some(u => u.isSystemAccount), false);
  assert.equal((await call("users?status=pending")).users[0].username, input.username);
  await call("users", "PATCH", { id: "main", status: "disabled" }, 404);
  await call("users", "PATCH", { id: "admin", status: "disabled" }, 400);
  await call("users", "PATCH", { id: "admin", newPassword: randomUUID() }, 400);
  for (const warehouseIds of [[], ["closed"], ["missing"]]) {
    await call("users", "PATCH", { id, warehouseIds, status: "active" }, 400);
  }
  await call("users", "PATCH", { id, workbookPermissions: { daily: edit } }, 400);
  await call("users", "PATCH", { id, workbookPermissions: { daily: none, "after-sales": { ...none, canDownload: true } } }, 400);
  const approved = safe(await call("users", "PATCH", { id, status: "active", warehouseIds: ["east", "east"],
    expectedRevision: pending.updatedAt, canEditInventory: true, workbookPermissions: both }));
  assert.equal(approved.user.warehouses.length, 1);
  assert.equal(approved.user.canViewInventory, true);
  assert.deepEqual(approved.user.workbookPermissions, both);
  await call("users", "PATCH", { id, status: "rejected", expectedRevision: pending.updatedAt }, 409);
  const found = await call("users?role=warehouse_manager&status=active&warehouseId=east&search=东仓&page=3&pageSize=1");
  assert.equal(found.users[0].id, id);
  assert.equal(found.pagination.page, 1);
  assert.equal(found.pending, 0);
  const token = login(id);
  selectSession(admin);
  assert.equal((await call("users", "PATCH", { id, warehouseIds: ["east"] })).sessionsRevoked, false);
  assert.equal((await call("users", "PATCH", { id, warehouseIds: ["west"] })).sessionsRevoked, true);
  selectSession(token);
  await call("auth/me", "GET", undefined, 401);
  selectSession(admin);
  await call(`users?id=${id}`, "DELETE", undefined, 403);
  login("main");
  const before = approved.user.updatedAt;
  await call(`users?id=${id}&expectedRevision=${encodeURIComponent(before)}`, "DELETE", undefined, 409);
  await call(`users?id=${id}`, "DELETE");
  assert.deepEqual(db.prepare("SELECT status,deletedBy FROM users WHERE id=?").get(id), { status: "deleted", deletedBy: "main" });
  await call("users", "PATCH", { id, status: "active" }, 404);
  await call("users?id=main", "DELETE", undefined, 400);
});

test("workbook-only downgrades revoke the affected leases without dropping the user's inventory session", async t => {
  const { call, login, db, sessions, selectSession } = sessionFixture(t);
  const admin = login("admin");
  const input = { username: "book-reader", password: randomUUID(), role: "viewer", canEditInventory: true,
    canViewInventory: false, warehouseIds: ["east"], workbookPermissions: both };
  const { user } = safe(await call("users", "POST", input, 201));
  assert.equal(user.canEditInventory, false);
  assert.equal(user.canViewInventory, true);
  assert.deepEqual(user.warehouses, []);
  const token = login(user.id);
  const session = sessions.activeSession(token).id;
  for (const category of ["daily", "after-sales"]) {
    db.prepare(`INSERT INTO workbooks(id,category,name,createdBy,updatedBy,createdAt,updatedAt)
      VALUES(?,?,?,'admin','admin','2026-12-01','2026-12-01')`).run(category, category, category);
    db.prepare("INSERT INTO workbook_edit_leases VALUES(?,?,?,'lease','2099-01-01')").run(category, user.id, session);
    db.prepare("INSERT INTO workbook_cell_leases VALUES(?,'a',0,1,?,?,'page','lease',1,'2099-01-01')").run(category, user.id, session);
  }
  selectSession(admin);
  const saved = await call("users", "PATCH", { id: user.id, workbookPermissions: { daily: read, "after-sales": edit } });
  assert.equal(saved.sessionsRevoked, false);
  for (const table of ["workbook_cell_leases", "workbook_edit_leases"]) {
    assert.deepEqual(db.prepare(`SELECT workbookId FROM ${table}`).pluck().all(), ["after-sales"]);
  }
  selectSession(token);
  assert.deepEqual((await call("auth/me")).user.workbookPermissions.daily, read);
  selectSession(admin);
  await call("users", "PATCH", { id: user.id, status: "disabled" });
  assert.equal(sessions.activeSession(token), undefined);
  assert.equal(db.prepare("SELECT count(*) FROM workbook_cell_leases").pluck().get(), 0);
  assert.equal(db.prepare("SELECT count(*) FROM workbook_edit_leases").pluck().get(), 0);
});

test("account creation is unique at commit, password reset invalidates all devices, credentials stay out of receipts", async t => {
  const { call, login, db, sessions } = sessionFixture(t);
  login("admin");
  const fields = { username: "receive-1", password: randomUUID(), role: "warehouse_manager", warehouseIds: ["west"] };
  await call("users", "POST", { ...fields, username: "!!" }, 400);
  await call("users", "POST", { ...fields, warehouseIds: [] }, 400);
  const prior = await call("users", "POST", fields, 201);
  await call("users", "POST", { ...fields, username: fields.username.toUpperCase() }, 409);
  const id = prior.user.id;
  const token = sessions.createSession(id, { os: null, browser: null });
  const fresh = randomUUID();
  assert.equal((await call("users", "PATCH", { id, newPassword: fields.password })).sessionsRevoked, false);
  const result = safe(await call("users", "PATCH", { id, newPassword: fresh }));
  assert.equal(result.sessionsRevoked, true);
  assert.equal(sessions.activeSession(token), undefined);
  await call("auth/login", "POST", fields, 401);
  await call("auth/login", "POST", { ...fields, password: fresh });
  assert.equal(db.prepare("SELECT COUNT(*) FROM operation_receipts").pluck().get(), 0);
  assert.match(db.prepare("SELECT password FROM users WHERE id=?").pluck().get(id), /^scrypt\$/);
});

test("profile uses the current login only, device revocation is scoped, changing password requires login again", async t => {
  const { login, selectSession, call, sessions, jar } = sessionFixture(t);
  const admin = login("admin");
  const password = randomUUID();
  const { user } = await call("users", "POST", { username: "test-agent", password, role: "viewer" }, 201);
  const a = login(user.id, "A");
  const b = login(user.id, "B");
  const c = login(user.id, "C");
  const list = safe(await call("account/sessions"));
  assert.equal(list.sessions.length, 3);
  await call("account/sessions", "DELETE", { id: sessions.activeSession(admin).id }, 404);
  await call("account/sessions", "DELETE", { allOthers: true, all: true }, 400);
  const target = list.sessions.find(row => row.browser === "A").id;
  assert.equal((await call("account/sessions", "DELETE", { id: target })).count, 1);
  assert.equal(sessions.activeSession(a), undefined);
  await call("account/sessions", "DELETE", { id: target }, 404);
  assert.equal((await call("account/sessions", "DELETE", { allOthers: true })).count, 1);
  assert.equal(sessions.activeSession(b), undefined);
  assert.ok(sessions.activeSession(c));
  await call("account", "PATCH", { realName: "  " }, 400);
  const saved = await call("account", "PATCH", { realName: "  张三  ", id: "admin", role: "admin" });
  assert.equal(saved.user.realName, "张三");
  assert.equal(saved.user.role, "viewer");
  assert.equal(safe(await call("account")).user.id, user.id);
  const next = randomUUID();
  await call("account", "PATCH", { oldPassword: randomUUID(), newPassword: next }, 400);
  await call("account", "PATCH", { oldPassword: password, newPassword: password }, 400);
  const result = safe(await call("account", "PATCH", { currentPassword: password, newPassword: next }));
  assert.equal(result.requiresLogin, true);
  assert.equal(jar.get(sessions.SESSION_COOKIE).maxAge, 0);
  await call("account", "GET", undefined, 401);
  await call("auth/login", "POST", { username: user.username, password: next });
  assert.equal((await call("account/sessions", "DELETE", { all: true })).requiresLogin, true);
  selectSession(admin);
  assert.equal((await call("account")).user.id, "admin");
});

test("the operator and the target are rechecked after password derivation", async t => {
  const { login, call, db, sessions } = sessionFixture(t);
  const operator = login("admin");
  const creating = call("users", "POST", { username: "cancelled", role: "viewer", password: randomUUID() }, 401);
  sessions.revokeSession(operator);
  await creating;
  assert.equal(db.prepare("SELECT count(*) FROM users WHERE username='cancelled'").pluck().get(), 0);
  login("admin");
  const { user } = await call("users", "POST", { username: "changing", role: "viewer", password: randomUUID() }, 201);
  const first = call("users", "PATCH", { id: user.id, expectedRevision: user.updatedAt, newPassword: randomUUID() }, 409);
  await call("users", "PATCH", { id: user.id, expectedRevision: user.updatedAt, status: "disabled" });
  await first;
  assert.equal(db.prepare("SELECT status FROM users WHERE id=?").pluck().get(user.id), "disabled");
});
