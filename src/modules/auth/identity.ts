import { AuthError, USER_ROLES } from "@/lib/auth";
import db from "@/lib/db";
import { createPendingAccount, findCredentials, publicUser, upgradePassword } from "./accounts";
import { hashPassword, verifyPassword } from "./password";
import { createSession, LEGACY_SESSION_COOKIE, recordLogin, revokeSession, type requestDevice } from "./sessions";

export class UserValidationError extends Error {}

function credentials(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new UserValidationError("请输入账号和密码");
  const { username, password, realName } = input as Record<string, unknown>;
  if (typeof username !== "string" || !username.trim() || username.trim().length > 64 ||
      typeof password !== "string" || !password || password.length > 200) {
    throw new UserValidationError("请输入有效的账号和密码");
  }
  return { username: username.trim(), password, realName };
}

export function registrationFields(input: unknown) {
  const { username, password, realName } = credentials(input);
  if (!/^[\p{L}\p{N}_.-]{3,64}$/u.test(username)) throw new UserValidationError("账号需为 3–64 位字母、数字或 ._-");
  if (password.length < 8) throw new UserValidationError("密码需为 8–200 个字符");
  if (realName != null && (typeof realName !== "string" || realName.trim().length > 80)) {
    throw new UserValidationError("姓名需为 80 个字符以内的文字");
  }
  return { username, realName: realName?.trim() ?? "", password };
}

export async function register(input: unknown) {
  const { username, realName, password } = registrationFields(input);
  return createPendingAccount(username, realName, await hashPassword(password));
}

export async function signIn(input: unknown, device: ReturnType<typeof requestDevice>, previousLegacyToken?: string) {
  const { username, password } = credentials(input);
  const account = findCredentials(username);
  if (!account || !await verifyPassword(password, account.password)) {
    recordLogin(account?.id ?? null, username, "invalid_credentials", device);
    throw new AuthError("UNAUTHORIZED", "用户名或密码错误");
  }

  // Derivation yields to other requests. Revalidate the exact account under the write lock.
  const upgraded = account.password.startsWith("scrypt$") ? null : await hashPassword(password);
  const result = db.transaction(() => {
    const current = findCredentials(username);
    if (current?.id !== account.id || current.password !== account.password) {
      recordLogin(current?.id ?? null, username, "invalid_credentials", device);
      return new AuthError("UNAUTHORIZED", "账号信息已变更，请重新登录");
    }
    const user = publicUser(account.id);
    if (user?.status !== "active" || !USER_ROLES.includes(user.role)) {
      const pending = user?.status === "pending";
      recordLogin(account.id, username, pending ? "pending" : "disabled", device);
      return new AuthError("FORBIDDEN", pending ? "账号正在等待管理员审核" : "账号已停用，请联系管理员");
    }
    if (upgraded) upgradePassword(account.id, upgraded);
    if (previousLegacyToken) revokeSession(previousLegacyToken, LEGACY_SESSION_COOKIE);
    const token = createSession(user.id, device);
    recordLogin(user.id, username, "success", device);
    return { user, token };
  }).immediate();
  // Rejected sign-ins must commit their audit entry too.
  if (result instanceof AuthError) throw result;
  return result;
}
