import { createHash, randomBytes, randomUUID } from "node:crypto";
import db from "@/lib/db";
import { publicUser } from "./accounts";

export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
export const testMode = process.env.INVENTORY_TEST_MODE === "1";
// Fixed across builds and restarts. An old tab can expire its own cookie without
// overwriting a successful sign-in from another tab.
const sessionGeneration = "v2";
export const LEGACY_SESSION_COOKIE = testMode ? "sugrid_workspace_qa_session" : "inventory_session";
export const SESSION_COOKIE = `${LEGACY_SESSION_COOKIE}_${sessionGeneration}`;

export function sessionCookieOptions(request: Request) {
  const setting = process.env.SESSION_COOKIE_SECURE?.trim().toLowerCase();
  if (setting && !["true", "false", "1", "0"].includes(setting)) throw new Error("SESSION_COOKIE_SECURE 配置错误");
  const secure = setting ? setting === "true" || setting === "1" : new URL(request.url).protocol === "https:";
  return { path: "/", httpOnly: true, sameSite: "lax" as const, secure, maxAge: SESSION_MAX_AGE };
}

export function requestDevice(request: Request) {
  const agent = request.headers.get("user-agent")?.slice(0, 1000);
  if (!agent) return { browser: null, os: null };
  const browser = /EdgA?\//.test(agent) ? "Microsoft Edge"
    : /OPR\//.test(agent) ? "Opera"
    : /Firefox\//.test(agent) ? "Firefox"
    : /Chrome\/|CriOS\//.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari" : "其他浏览器";
  const os = /Windows NT/.test(agent) ? "Windows"
    : /Android/.test(agent) ? "Android"
    : /iPhone|iPad|iPod/.test(agent) ? "iOS"
    : /Macintosh|Mac OS X/.test(agent) ? "macOS"
    : /Linux/.test(agent) ? "Linux" : "其他系统";
  return { browser, os };
}

type Device = ReturnType<typeof requestDevice>;
type SignInResult = "invalid_credentials" | "pending" | "disabled" | "success";

export function recordLogin(userId: string | null, username: string, result: SignInResult, device: Device) {
  db.prepare("INSERT INTO login_events (id,userId,username,result,browser,os,createdAt) VALUES (?,?,?,?,?,?,?)")
    .run(randomUUID(), userId, username, result, device.browser, device.os, new Date().toISOString());
}

function tokenHash(token: string) {
  // Renaming a cookie alone would let a client replay the previous token.
  return `${sessionGeneration}:${createHash("sha256").update(token).digest("hex")}`;
}

export function pruneSessions(now = new Date().toISOString()) {
  // Prior releases stored bare hex digests. Both workbook lease tables cascade
  // on session deletion. A simultaneous new login always has a tagged digest.
  db.prepare(`DELETE FROM sessions
    WHERE expiresAt <= ? OR revokedAt IS NOT NULL OR instr(tokenHash, ':') = 0`).run(now);
}

export function createSession(userId: string, device: Device) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const created = now.toISOString();
  const expiry = new Date(now.getTime() + SESSION_MAX_AGE * 1000).toISOString();
  pruneSessions(created);
  db.prepare(`INSERT INTO sessions (id, userId, tokenHash, expiresAt, createdAt, lastSeenAt, browser, os)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), userId, tokenHash(token), expiry, created, created, device.browser, device.os);
  return token;
}

export function releaseEdits(userId: string, category?: string) {
  const filter = category ? " AND workbookId IN (SELECT id FROM workbooks WHERE category = ?)" : "";
  const args = category ? [userId, category] : [userId];
  db.prepare(`DELETE FROM workbook_edit_leases WHERE userId = ?${filter}`).run(...args);
  db.prepare(`DELETE FROM workbook_cell_leases WHERE userId = ?${filter}`).run(...args);
}

// A revoked session cannot keep either a cell or a workbook reserved.
export function revokeLogins(userId: string, scope: { only?: string; except?: string } = {}) {
  const now = new Date().toISOString();
  const condition = scope.only ? " AND id = ?" : scope.except ? " AND id <> ?" : "";
  const id = scope.only || scope.except;
  const revoked = db.prepare(`UPDATE sessions SET revokedAt = ? WHERE userId = ? AND revokedAt IS NULL
    AND expiresAt > ?${condition}`).run(now, userId, now, ...(id ? [id] : []));
  if (id) {
    const valid = "SELECT id FROM sessions WHERE userId = ? AND revokedAt IS NULL AND expiresAt > ?";
    db.prepare(`DELETE FROM workbook_edit_leases WHERE userId = ? AND sessionId NOT IN (${valid})`).run(userId, userId, now);
    db.prepare(`DELETE FROM workbook_cell_leases WHERE userId = ? AND sessionId NOT IN (${valid})`).run(userId, userId, now);
  } else releaseEdits(userId);
  return revoked.changes;
}

export function activeSession(token: string) {
  return db.prepare<[string, string], { id: string; userId: string }>(
    "SELECT id, userId FROM sessions WHERE tokenHash = ? AND revokedAt IS NULL AND expiresAt > ?",
  ).get(tokenHash(token), new Date().toISOString());
}

export function refreshSession(id: string, userId: string) {
  const now = new Date().toISOString();
  return db.prepare(`UPDATE sessions SET lastSeenAt = ? WHERE id = ? AND userId = ?
    AND tokenHash GLOB ? AND revokedAt IS NULL AND expiresAt > ?`)
    .run(now, id, userId, `${sessionGeneration}:*`, now).changes === 1;
}

export function revokeSession(token: string) {
  db.transaction(() => {
    const row = activeSession(token);
    if (row) revokeLogins(row.userId, { only: row.id });
  }).immediate();
}

export function sessionUser(token: string) {
  const now = new Date().toISOString();
  return db.transaction(() => {
    const row = db.prepare<[string, string, string], { userId: string }>(`
      UPDATE sessions SET lastSeenAt = ? WHERE tokenHash = ? AND revokedAt IS NULL AND expiresAt > ?
      RETURNING userId
    `).get(now, tokenHash(token), now);
    return row ? publicUser(row.userId) : null;
  })();
}

type AccountDevice = Device & { id: string; createdAt: string };
type SessionRow = AccountDevice & { lastSeenAt: string | null; expiresAt: string; current: number };

export function accountSessions(userId: string, token: string) {
  const rows = db.prepare<[string, string, string], SessionRow>(`
    SELECT id, browser, os, createdAt, lastSeenAt, expiresAt, tokenHash = ? AS current
    FROM sessions WHERE userId = ? AND revokedAt IS NULL AND expiresAt > ?
    ORDER BY lastSeenAt DESC, createdAt DESC, id DESC
  `).all(tokenHash(token), userId, new Date().toISOString());
  return rows.map(row => ({
    ...row, browser: row.browser || "未记录", os: row.os || "未记录",
    current: row.current === 1, isCurrent: row.current === 1, lastActiveAt: row.lastSeenAt,
  }));
}

const loginMessages: Record<SignInResult, string> = {
  success: "登录成功", invalid_credentials: "用户名或密码错误", pending: "等待管理员审核", disabled: "账号不可用",
};

export function loginHistory(userId: string, page: number, pageSize: number) {
  return db.transaction(() => {
    const { total } = db.prepare<[string], { total: number }>(
      "SELECT COUNT(*) AS total FROM login_events WHERE userId = ?",
    ).get(userId)!;
    const events = db.prepare<[string, number, number], AccountDevice & { result: SignInResult }>(`
      SELECT id, browser, os, createdAt, result FROM login_events WHERE userId = ?
      ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?
    `).all(userId, pageSize, (page - 1) * pageSize);
    const records = events.map(event => ({
      ...event, browser: event.browser || "未记录", os: event.os || "未记录",
      success: event.result === "success", message: loginMessages[event.result] || "登录未成功",
    }));
    return { records, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  })();
}
