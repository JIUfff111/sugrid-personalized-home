import { randomUUID } from "node:crypto";
import { AuthError, loginUser, type AuthUser, type Login } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, invalid, missing, object, text } from "@/lib/trade";
import { findCredentials, publicUser, UsernameTaken } from "./accounts";
import { applyGrants, memberGrants } from "./grants";
import { registrationFields } from "./identity";
import { hashPassword, verifyPassword } from "./password";
import { checkRevision, newPassword, nextUpdate } from "./profile";
import { revokeLogins } from "./sessions";

function target(actor: AuthUser, id: string) {
  if (!id) invalid("请选择要管理的账号");
  const user = publicUser(id);
  if (!user || (user.isSystemAccount && !actor.isSystemAccount)) missing("账号不存在");
  if (user.id === actor.id) invalid("请在个人账号中维护本人的姓名与密码");
  if (user.isSystemAccount) invalid("内置系统管理员受保护");
  return user;
}

function protectAdministrator(user: AuthUser) {
  if (user.role !== "admin" || user.status !== "active") return;
  const another = db.prepare("SELECT 1 FROM users WHERE role='admin' AND status='active' AND id <> ?").get(user.id);
  if (!another) invalid("必须保留至少一个有效管理员");
}

export async function createMember(login: Login, input: unknown) {
  loginUser(login, "admin");
  if (!object(input)) invalid("请填写账号资料");
  const { username, password, realName } = registrationFields(input);
  const encoded = await hashPassword(password);
  return db.transaction(() => {
    const actor = loginUser(login, "admin");
    if (findCredentials(username)) throw new UsernameTaken("用户名已存在");
    const grants = memberGrants(input);
    const id = `user_${randomUUID()}`;
    const now = nextUpdate();
    db.prepare(`INSERT INTO users(id,username,realName,password,role,status,canViewInventory,canEditInventory,createdAt,updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id, username, realName || null, encoded, grants.role, grants.status,
      Number(grants.canViewInventory), Number(grants.canEditInventory), now, now);
    applyGrants(id, grants, actor.id, now);
    return { user: publicUser(id)!, message: "账号已创建" };
  }).immediate();
}

export async function updateMember(login: Login, input: unknown) {
  const actor = loginUser(login, "admin");
  if (!object(input)) invalid("请填写账号资料");
  const user = target(actor, text(input.id ?? input.userId));
  checkRevision(input, user.updatedAt);
  if (input.username !== undefined && input.username !== user.username) invalid("登录账号不能更改");
  if (input.realName !== undefined && typeof input.realName !== "string") invalid("姓名格式不正确");
  const realName = input.realName === undefined ? user.realName : text(input.realName) || null;
  if (realName && realName.length > 80) invalid("姓名不能超过 80 个字符");
  const requested = input.newPassword ?? input.password;
  let encoded: string | undefined;
  if (requested !== undefined) {
    const password = newPassword(requested);
    const previous = findCredentials(user.username);
    if (previous?.id !== user.id) conflict("账号已变化，请重新读取");
    if (!await verifyPassword(password, previous.password)) encoded = await hashPassword(password);
  }

  return db.transaction(() => {
    const current = target(loginUser(login, "admin"), user.id);
    checkRevision({ expectedRevision: user.updatedAt }, current.updatedAt);
    const grants = memberGrants(input, current);
    const { role, status, canViewInventory, canEditInventory } = grants;
    const sessionsRevoked = grants.accessChanged || !!encoded;
    if (!sessionsRevoked && realName === current.realName && !grants.permissions) {
      return { user: current, sessionsRevoked, message: "账号资料未发生变化" };
    }
    if (role !== "admin" || status !== "active") protectAdministrator(current);
    const now = nextUpdate(current.updatedAt);
    db.prepare(`UPDATE users SET realName=?, role=?, status=?, canViewInventory=?, canEditInventory=?,
      password=COALESCE(?,password), updatedAt=? WHERE id=?`).run(realName, role, status,
      Number(canViewInventory), Number(canEditInventory), encoded ?? null, now, user.id);
    applyGrants(user.id, grants, actor.id, now);
    if (sessionsRevoked) revokeLogins(user.id);
    const message = encoded ? "密码已重置，原登录设备已退出" : sessionsRevoked ? "账号已更新，原登录设备已退出" : "账号已更新";
    return { user: publicUser(user.id)!, sessionsRevoked, message };
  }).immediate();
}

export function removeMember(login: Login, params: URLSearchParams) {
  return db.transaction(() => {
    const actor = loginUser(login, "admin");
    if (!actor.isSystemAccount) throw new AuthError("FORBIDDEN", "仅内置系统管理员可以删除其他账号");
    const user = target(actor, text(params.get("id")));
    checkRevision({ expectedRevision: params.get("expectedRevision") ?? undefined }, user.updatedAt);
    protectAdministrator(user);
    const now = nextUpdate(user.updatedAt);
    db.prepare("UPDATE users SET status='deleted', deletedAt=?, deletedBy=?, updatedAt=? WHERE id=?")
      .run(now, actor.id, now, user.id);
    revokeLogins(user.id);
    return { id: user.id, message: "账号已删除" };
  }).immediate();
}
