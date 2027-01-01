import { cookies } from "next/headers";
import { signIn } from "@/modules/auth/identity";
import { LEGACY_SESSION_COOKIE, requestDevice, revokeSession, sessionCookieOptions, SESSION_COOKIE, testMode } from "@/modules/auth/sessions";
import { authFailure, authSuccess, readAuthBody } from "../response";

export async function POST(request: Request) {
  try {
    const options = sessionCookieOptions(request);
    const previous = (await cookies()).get(LEGACY_SESSION_COOKIE)?.value;
    const { user, token } = await signIn(await readAuthBody(request), requestDevice(request), previous);
    try {
      const response = authSuccess({ user, testMode });
      response.cookies.set(SESSION_COOKIE, token, options);
      if (previous) response.cookies.set(LEGACY_SESSION_COOKIE, "", { ...options, maxAge: 0 });
      return response;
    } catch (error) {
      revokeSession(token);
      throw error;
    }
  } catch (error) {
    return authFailure(error);
  }
}
