import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

function fixture(t, qa = true) {
  const db = new Database(":memory:");
  const previous = { ...process.env };
  process.env.INVENTORY_TEST_MODE = qa ? "1" : "0";
  delete process.env.SESSION_COOKIE_SECURE;
  t.after(() => {
    db.close();
    for (const key of ["INVENTORY_TEST_MODE", "SESSION_COOKIE_SECURE"]) {
      if (previous[key] == null) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  initDatabase(db);
  const jar = new Map();
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db },
    "next/headers": { cookies: async () => jar },
  });
  const auth = load("@/lib/auth");
  const session = load("@/modules/auth/sessions");
  async function call(action, body, status, protocol = "http") {
    const route = load(`@/app/api/auth/${action}/route`);
    const request = new Request(`${protocol}://localhost/api/auth/${action}`, {
      method: action === "me" ? "GET" : "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/100" },
    });
    const response = await route[request.method](request);
    const data = await response.json();
    assert.equal(response.status, status, data.error?.message);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(data.success, status < 400);
    assert.ok(data.timestamp);
    if (data.data?.user) {
      assert.equal(Object.hasOwn(data.data.user, "password"), false);
      assert.equal(Object.hasOwn(data.data, "token"), false);
    }
    for (const cookie of response.cookies.getAll()) jar.set(cookie.name, cookie);
    return data;
  }
  const input = { username: "experience-qa", password: randomUUID() };
  return { auth, session, jar, call, db, input, load };
}

test("registration always starts pending, then login and /me honor current warehouse and workbook grants", async t => {
  const { auth, session, jar, call, db, input } = fixture(t);
  await call("me", undefined, 401);
  for (const body of ["invalid-json", null, [], { username: 3, password: input.password }]) {
    await call("register", body, 400);
    await call("login", body, 400);
  }
  const { data: { user } } = await call("register", { ...input, role: "admin", status: "active", realName: " 测试 " }, 201);
  assert.equal(user.role, "warehouse_manager");
  assert.equal(user.status, "pending");
  assert.equal(user.realName, "测试");
  await call("register", { ...input, username: `  ${input.username.toUpperCase()} ` }, 409);
  await call("login", { ...input, password: randomUUID() }, 401);
  await call("login", input, 403);
  assert.equal(jar.size, 0);
  db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(user.id);
  db.prepare("INSERT INTO user_warehouses (userId, warehouseId) VALUES (?, 'warehouse_main')").run(user.id);
  const login = await call("login", input, 200);
  assert.equal(login.data.testMode, true);
  assert.equal(session.SESSION_COOKIE, "sugrid_workspace_qa_session_v2");
  const cookie = jar.get(session.SESSION_COOKIE);
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.maxAge, 7 * 24 * 60 * 60);
  assert.equal(cookie.path, "/");
  assert.deepEqual(db.prepare("SELECT result FROM login_events ORDER BY rowid").pluck().all(), ["invalid_credentials", "pending", "success"]);
  assert.deepEqual(db.prepare("SELECT browser, os FROM sessions").get(), { browser: "Chrome", os: "Windows" });
  const manager = await auth.requireRole("warehouse_manager");
  assert.deepEqual(auth.warehouseScope(manager, null, "i"), { sql: "i.warehouseId IN (?)", params: ["warehouse_main"] });
  await assert.rejects(auth.requireRole("admin"), { status: 403 });
  db.prepare("INSERT INTO user_workbook_permissions (userId, category, access, canDownload) VALUES (?, 'daily', 'edit', 1)").run(user.id);
  db.prepare("UPDATE warehouses SET status = 'inactive' WHERE id = 'warehouse_main'").run();
  const current = (await call("me", undefined, 200)).data.user;
  assert.deepEqual(current.workbookPermissions.daily, { access: "edit", canDownload: true });
  assert.deepEqual(auth.warehouseScope(current), { sql: "0 = 1", params: [] });
  assert.throws(() => auth.warehouseScope(current, "warehouse_main"), { status: 403 });
  await call("logout", undefined, 200);
  assert.equal(jar.get(session.SESSION_COOKIE).maxAge, 0);
  assert.ok(db.prepare("SELECT revokedAt FROM sessions").pluck().get());
  await call("me", undefined, 401);
});

test("legacy upgrade, session creation and success audit are atomic and retryable", async t => {
  const { auth, session, jar, call, db, input } = fixture(t, false);
  const id = randomUUID();
  db.prepare("INSERT INTO users (id,username,password,role,status) VALUES (?,?,?,'admin','active')").run(id, input.username, input.password);
  db.exec(`CREATE TRIGGER reject_event BEFORE INSERT ON login_events WHEN NEW.result='success'
    BEGIN SELECT RAISE(ABORT, 'temporary outage'); END`);
  await call("login", input, 500);
  assert.equal(jar.size, 0);
  assert.equal(db.prepare("SELECT count(*) FROM sessions").pluck().get(), 0);
  assert.equal(db.prepare("SELECT password LIKE 'scrypt$%' FROM users WHERE id = ?").pluck().get(id), 0);
  db.exec("DROP TRIGGER reject_event");
  await call("login", input, 200, "https");
  assert.equal(db.prepare("SELECT password LIKE 'scrypt$%' FROM users WHERE id = ?").pluck().get(id), 1);
  assert.equal(session.SESSION_COOKIE, "inventory_session_v2");
  assert.equal(jar.get(session.SESSION_COOKIE).secure, true);
  const admin = await auth.requireRole("admin");
  assert.equal(admin.id, id);
  assert.deepEqual(auth.warehouseScope(admin, "warehouse_main"), { sql: "warehouseId = ?", params: ["warehouse_main"] });
  db.exec(`CREATE TRIGGER reject_seen BEFORE UPDATE OF lastSeenAt ON sessions
    BEGIN SELECT RAISE(ABORT, 'temporary outage'); END`);
  await call("me", undefined, 500);
  db.exec("DROP TRIGGER reject_seen");
  await call("me", undefined, 200);
  db.prepare("UPDATE users SET status='disabled' WHERE id=?").run(id);
  await call("me", undefined, 401);
  await call("login", input, 403);
});

function previousLogin(db, userId) {
  const token = randomUUID();
  const id = randomUUID();
  const hash = createHash("sha256").update(token).digest("hex");
  db.prepare("INSERT INTO sessions (id,userId,tokenHash,expiresAt) VALUES (?,?,?,'2099-01-01')")
    .run(id, userId, hash);
  return { id, userId, token };
}

test("updating preserves active logins, their original expiry and their workbook leases across devices", async t => {
  const { db, session, auth, jar, call, input, load } = fixture(t, false);
  db.pragma("foreign_keys = ON");
  const add = db.prepare("INSERT INTO users(id,username,password,role,status) VALUES(?,?,?,'admin','active')");
  add.run("first", input.username, input.password);
  add.run("second", "second", randomUUID());
  const old = previousLogin(db, "first");
  const otherDevice = previousLogin(db, "first");
  const otherUser = previousLogin(db, "second");
  db.exec(`INSERT INTO workbooks(id,category,name,createdBy,updatedBy,createdAt,updatedAt)
    VALUES('book','daily','验收','first','first','2026-12-01','2026-12-01')`);
  db.prepare("INSERT INTO workbook_edit_leases VALUES('book','first',?,'lease','2099-01-01')").run(old.id);
  db.prepare("INSERT INTO workbook_cell_leases VALUES('book','sheet',0,1,'second',?,'page','lease',1,'2099-01-01')")
    .run(otherUser.id);

  assert.equal(session.LEGACY_SESSION_COOKIE, "inventory_session");
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  assert.equal((await call("me", undefined, 200)).data.user.id, "first");
  assert.equal(jar.get(session.LEGACY_SESSION_COOKIE).value, old.token);
  assert.equal(jar.has(session.SESSION_COOKIE), false);
  const login = await auth.requireLogin();
  assert.equal(login.id, old.id);
  assert.equal(auth.loginUser(login).id, "first");
  const account = load("@/app/api/account/sessions/route");
  const devices = (await (await account.GET()).json()).data.sessions;
  assert.deepEqual(devices.filter(row => row.isCurrent).map(row => row.id), [old.id]);
  assert.equal(devices.length, 2);

  // A login in a different browser must not remove another device's session or locks.
  jar.clear();
  await call("login", input, 200);
  jar.clear();
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  const restarted = loadApi({ "@/lib/db": { __esModule: true, default: db }, "next/headers": { cookies: async () => jar } });
  assert.equal((await restarted("@/lib/auth").requireUser()).id, "first");
  assert.equal(db.prepare("SELECT expiresAt FROM sessions WHERE id=?").pluck().get(old.id), "2099-01-01");
  assert.equal(db.prepare("SELECT sessionId FROM workbook_edit_leases").pluck().get(), old.id);
  assert.equal(db.prepare("SELECT sessionId FROM workbook_cell_leases").pluck().get(), otherUser.id);

  await call("logout", undefined, 200);
  assert.equal(jar.get(session.LEGACY_SESSION_COOKIE).maxAge, 0);
  assert.equal(jar.has(session.SESSION_COOKIE), false);
  assert.throws(() => auth.loginUser(login), { status: 401 });
  assert.equal(db.prepare("SELECT count(*) FROM workbook_edit_leases").pluck().get(), 0);
  assert.equal(db.prepare("SELECT sessionId FROM workbook_cell_leases").pluck().get(), otherUser.id);
  jar.set(session.LEGACY_SESSION_COOKIE, { value: otherDevice.token });
  assert.equal((await auth.requireLogin()).id, otherDevice.id);
});

test("a successful re-login replaces just the presented legacy session and preserves other devices", async t => {
  const { db, jar, session, call, input } = fixture(t);
  db.prepare("INSERT INTO users(id,username,password,role,status) VALUES('admin',?,?,'admin','active')")
    .run(input.username, input.password);
  const old = previousLogin(db, "admin");
  assert.equal(session.LEGACY_SESSION_COOKIE, "sugrid_workspace_qa_session");
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  await call("login", { ...input, password: randomUUID() }, 401);
  await call("me", undefined, 200);
  await call("login", input, 200);
  assert.equal(jar.get(session.LEGACY_SESSION_COOKIE).maxAge, 0);
  const current = jar.get(session.SESSION_COOKIE).value;
  const other = session.createSession("admin", { browser: "Other", os: null });
  assert.equal(session.accountSessions("admin", session.activeSession(current).id).length, 2);
  const freshServer = loadApi({ "@/lib/db": { __esModule: true, default: db }, "next/headers": { cookies: async () => jar } });
  const restarted = freshServer("@/modules/auth/sessions");
  assert.equal(restarted.sessionUser(current).id, "admin");
  assert.equal(restarted.sessionUser(other).id, "admin");

  jar.clear();
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  await call("me", undefined, 401);
  await call("logout", undefined, 200);
  assert.equal(jar.has(session.SESSION_COOKIE), false);
  jar.set(session.SESSION_COOKIE, { value: current });
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  await call("me", undefined, 200);
  assert.equal(jar.get(session.SESSION_COOKIE).value, current);
  assert.equal(restarted.sessionUser(other).id, "admin");
  assert.equal(restarted.activeSession(old.token, session.LEGACY_SESSION_COOKIE), undefined);
});

test("an expired, revoked or disabled legacy login cannot resume after an update", async t => {
  const { db, session, auth, jar, call, input } = fixture(t);
  db.prepare("INSERT INTO users(id,username,password,role,status) VALUES('admin',?,?,'admin','active')")
    .run(input.username, input.password);
  const old = previousLogin(db, "admin");
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  const login = await auth.requireLogin();
  db.exec("UPDATE users SET status='disabled'");
  await call("me", undefined, 401);
  assert.throws(() => auth.loginUser(login), { status: 401 });
  db.exec("UPDATE users SET status='active'; UPDATE sessions SET expiresAt='2020-01-01'");
  await call("me", undefined, 401);
  await assert.rejects(auth.requireLogin(), { status: 401 });
  assert.throws(() => auth.loginUser(login), { status: 401 });
  db.exec("UPDATE sessions SET expiresAt='2099-01-01', revokedAt='2026-12-31'");
  await call("me", undefined, 401);
  await assert.rejects(auth.requireLogin(), { status: 401 });
  await call("login", input, 200);
  assert.equal(db.prepare("SELECT count(*) FROM sessions WHERE id=?").pluck().get(old.id), 0);
});

test("current cookie takes precedence over a legacy account and logout clears both", async t => {
  const { db, session, auth, jar, call, input } = fixture(t);
  const add = db.prepare("INSERT INTO users(id,username,password,role,status) VALUES(?,?,?,'admin','active')");
  add.run("first", input.username, input.password);
  add.run("second", "second", randomUUID());
  const old = previousLogin(db, "first");
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  jar.set(session.SESSION_COOKIE, { value: old.token });
  await call("me", undefined, 401);
  await assert.rejects(auth.requireLogin(), { status: 401 });
  const current = session.createSession("second", { browser: null, os: null });
  jar.set(session.SESSION_COOKIE, { value: current });
  assert.equal((await call("me", undefined, 200)).data.user.id, "second");
  assert.equal((await auth.requireLogin()).userId, "second");
  await call("logout", undefined, 200);
  assert.equal(jar.get(session.SESSION_COOKIE).maxAge, 0);
  assert.equal(jar.get(session.LEGACY_SESSION_COOKIE).maxAge, 0);
  assert.equal(session.activeSession(current), undefined);
  assert.equal(session.activeSession(old.token, session.LEGACY_SESSION_COOKIE), undefined);
});

test("signing out the current legacy device from account settings expires its cookie", async t => {
  const { db, session, jar, load, input } = fixture(t);
  db.prepare("INSERT INTO users(id,username,password,role,status) VALUES('admin',?,?,'admin','active')")
    .run(input.username, input.password);
  const old = previousLogin(db, "admin");
  jar.set(session.LEGACY_SESSION_COOKIE, { value: old.token });
  const account = load("@/app/api/account/sessions/route");
  const request = new Request("http://localhost/api/account/sessions", {
    method: "DELETE", body: JSON.stringify({ id: old.id }),
  });
  const response = await account.DELETE(request);
  assert.equal(response.status, 200);
  assert.equal(response.cookies.get(session.LEGACY_SESSION_COOKIE).maxAge, 0);
  assert.equal(session.activeSession(old.token, session.LEGACY_SESSION_COOKIE), undefined);
});

test("personal account shows only the signed-in user's active sessions and paged login events", async t => {
  const { session, jar, db, input, load } = fixture(t);
  async function account(path, status = 200) {
    const route = load(`@/app/api/account/${path.split("?")[0]}/route`);
    const response = await route.GET(new Request(`http://localhost/api/account/${path}`));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result = await response.json();
    assert.equal(result.success, status === 200);
    return result.data;
  }
  await account("sessions", 401);
  await account("login-history", 401);

  const insert = db.prepare("INSERT INTO users (id,username,password,role,status) VALUES (?,?,?,'viewer','active')");
  insert.run("viewer", input.username, input.password);
  insert.run("other", "other", randomUUID());
  const unknown = { os: null, browser: null };
  const chrome = { os: "Windows", browser: "Chrome" };
  session.createSession("other", chrome);
  const revoked = session.createSession("viewer", { ...chrome, browser: "revoked" });
  session.createSession("viewer", { ...chrome, browser: "expired" });
  session.createSession("viewer", unknown);
  const token = session.createSession("viewer", chrome);
  jar.set(session.SESSION_COOKIE, { value: token });
  session.revokeSession(revoked);
  db.prepare("UPDATE sessions SET expiresAt='2020-01-01T00:00:00Z' WHERE browser='expired'").run();

  const { sessions } = await account("sessions?userId=other");
  assert.equal(sessions.length, 2);
  assert.equal(sessions.filter(row => row.current).length, 1);
  assert.equal(sessions.find(row => row.isCurrent).browser, "Chrome");
  assert.equal(sessions.find(row => !row.current).os, "未记录");
  for (const row of sessions) {
    assert.equal(row.current, row.isCurrent);
    assert.equal(row.lastActiveAt, row.lastSeenAt);
    assert.equal(Object.hasOwn(row, "tokenHash"), false);
    assert.equal(Object.hasOwn(row, "token"), false);
  }

  assert.deepEqual((await account("login-history")).records, []);
  session.recordLogin("other", "other", "success", chrome);
  session.recordLogin(null, input.username, "invalid_credentials", unknown);
  session.recordLogin("viewer", input.username, "invalid_credentials", unknown);
  db.prepare("UPDATE login_events SET createdAt='2020-01-01T00:00:00Z' WHERE userId='viewer'").run();
  session.recordLogin("viewer", input.username, "success", chrome);
  const first = await account("login-history?userId=other&page=1&pageSize=1");
  assert.deepEqual(first.pagination, { page: 1, pageSize: 1, total: 2, totalPages: 2 });
  assert.equal(first.records.length, 1);
  assert.equal(first.records[0].message, "登录成功");
  const second = await account("login-history?page=2&pageSize=1");
  assert.equal(second.records[0].success, false);
  assert.equal(second.records[0].message, "用户名或密码错误");
  assert.equal(second.records[0].browser, "未记录");
  const bounded = await account("login-history?page=-1&pageSize=101");
  assert.deepEqual(bounded.pagination, { page: 1, pageSize: 100, total: 2, totalPages: 1 });
  session.revokeSession(token);
  await account("sessions", 401);
  await account("login-history", 401);
});
