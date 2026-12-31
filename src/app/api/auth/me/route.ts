import { cookies } from "next/headers";
import { AuthError, getCurrentUser } from "@/lib/auth";
import { LEGACY_SESSION_COOKIE, pruneSessions, sessionCookieOptions, testMode } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../response";

export async function GET(request: Request) {
  try {
    const previous = (await cookies()).get(LEGACY_SESSION_COOKIE)?.value;
    if (previous) pruneSessions();
    const user = await getCurrentUser();
    const response = user
      ? authSuccess({ user, testMode })
      : authFailure(new AuthError("UNAUTHORIZED", previous ? "工作台已更新，请重新登录" : "登录已失效，请重新登录"));
    if (previous) response.cookies.set(LEGACY_SESSION_COOKIE, "", { ...sessionCookieOptions(request), maxAge: 0 });
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
