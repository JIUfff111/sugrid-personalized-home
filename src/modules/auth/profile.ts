import { loginUser, type Login } from "@/lib/auth";
import db from "@/lib/db";
import { conflict, invalid, missing, object, text, type Data } from "@/lib/trade";
import { findCredentials, upgradePassword } from "./accounts";
import { hashPassword, verifyPassword } from "./password";
import { revokeLogins } from "./sessions";

export function nextUpdate(previous?: string) {
  const last = Date.parse(previous || "");
  return new Date(Number.isFinite(last) ? Math.max(Date.now(), last + 1) : Date.now()).toISOString();
}

export function checkRevision(input: Data, revision?: string) {
  if (input.expectedRevision !== undefined && input.expectedRevision !== revision) {
    conflict("账号资料已变化，请重新读取后再核对", { kind: "stale_account" });
  }
}

export function newPassword(value: unknown) {
  if (typeof value !== "string" || value.length < 8 || value.length > 200) invalid("密码需为 8–200 个字符");
  return value;
}

export async function updateProfile(login: Login, input: unknown) {
  if (!object(input)) invalid("请填写个人资料");
  if (input.newPassword === undefined) {
    const realName = text(input.realName);
    if (!realName || realName.length > 80) invalid("姓名需为 1–80 个字符");
    return db.transaction(() => {
      const user = loginUser(login);
      if (realName === user.realName) return { user, requiresLogin: false, message: "姓名已是最新" };
      checkRevision(input, user.updatedAt);
      const updatedAt = nextUpdate(user.updatedAt);
      db.prepare("UPDATE users SET realName = ?, updatedAt = ? WHERE id = ?").run(realName, updatedAt, user.id);
      return { user: { ...user, realName, updatedAt }, requiresLogin: false, message: "个人资料已保存" };
    }).immediate();
  }

  const previous = input.oldPassword ?? input.currentPassword;
  if (typeof previous !== "string" || !previous || previous.length > 200) invalid("请输入当前密码");
  const password = newPassword(input.newPassword);
  const actor = loginUser(login);
  const account = findCredentials(actor.username);
  if (!account || account.id !== actor.id || !await verifyPassword(previous, account.password)) invalid("当前密码不正确");
  if (previous === password) invalid("新密码不能与当前密码相同");
  const encoded = await hashPassword(password);
  return db.transaction(() => {
    const user = loginUser(login);
    if (findCredentials(user.username)?.password !== account.password) conflict("密码已变更，请重新登录");
    upgradePassword(user.id, encoded);
    revokeLogins(user.id);
    return { requiresLogin: true, message: "密码已修改，请重新登录" };
  }).immediate();
}

export function signOutDevices(login: Login, input: unknown) {
  if (!object(input)) invalid("请选择要退出的设备");
  const id = text(input.id);
  const others = input.allOthers === true;
  const all = input.all === true;
  if (Number(others) + Number(all) + Number(!!id) !== 1) invalid("请指定一种退出范围");
  return db.transaction(() => {
    const user = loginUser(login);
    const count = revokeLogins(user.id, others ? { except: login.id } : { only: id });
    if (id && !count) missing("设备已退出或不存在");
    return { requiresLogin: all || id === login.id, count, message: `已退出 ${count} 台设备` };
  }).immediate();
}
