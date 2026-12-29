import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { initDatabase } from "../scripts/database.cjs";
import { loadApi } from "./auth-loader.mjs";

// Use real account projections, cookies and grants. Each fixture owns its database.
export function sessionFixture(t, overrides = {}, file = ":memory:") {
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  initDatabase(db);
  t.after(() => {
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
    db.close();
  });
  db.exec(`INSERT INTO warehouses(id,code,name,warehouseName,status) VALUES
    ('east','E','东仓','东仓','active'), ('west','W','西仓','西仓','active'), ('closed','X','停用仓','停用仓','inactive')`);
  const add = db.prepare("INSERT INTO users(id,username,password,role,isSystemAccount) VALUES(?,?,?,?,?)");
  add.run("main", "builtin", randomUUID(), "admin", 1);
  add.run("admin", "experience-qa", randomUUID(), "admin", 0);
  add.run("viewer", "viewer", randomUUID(), "viewer", 0);
  const jar = new Map();
  const load = loadApi({
    "@/lib/db": { __esModule: true, default: db, getDatabase: () => db },
    "next/headers": { cookies: async () => jar }, ...overrides,
  });
  const sessions = load("@/modules/auth/sessions");
  function selectSession(token) {
    if (!token) jar.clear();
    else jar.set(sessions.SESSION_COOKIE, { value: token });
  }
  function login(id, browser = "Chrome") {
    const token = sessions.createSession(id, { browser, os: "Windows" });
    selectSession(token);
    return token;
  }
  async function call(path, method = "GET", body, status = 200) {
    const parts = path.split("?")[0].split("/");
    const params = {};
    if (parts[0] === "workbooks" && parts[1]) {
      params.id = parts[1];
      parts[1] = "[id]";
    }
    if (parts[0] === "data-management" && parts[1] && !["resources", "import", "export", "conflicts"].includes(parts[1])) {
      params.resource = parts[1];
      parts[1] = "[resource]";
    }
    const route = load(`@/app/api/${parts.join("/")}/route`);
    const request = new Request(`http://localhost/api/${path}`, { method,
      body: body instanceof FormData || typeof body === "string" ? body : JSON.stringify(body) });
    const response = await route[method](request, { params: Promise.resolve(params) });
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    if (response.headers.get("content-disposition")) {
      assert.equal(response.status, status);
      return response;
    }
    const payload = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${payload.error?.message || response.status}`);
    assert.equal(payload.success, status < 400);
    // Inventory reports also use standard Response objects without a Next.js cookie store.
    for (const cookie of response.cookies?.getAll() ?? []) jar.set(cookie.name, cookie);
    return payload.data ?? payload.error;
  }
  return { db, jar, login, selectSession, load, call, sessions };
}
