import { cookies } from "next/headers";
import { LEGACY_SESSION_COOKIE, pruneSessions, revokeSession, sessionCookieOptions, SESSION_COOKIE } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../response";

export async function POST(request: Request) {
  try {
    const options = sessionCookieOptions(request);
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value;
    if (token) revokeSession(token);
    const response = authSuccess({ loggedOut: true });
    if (token) response.cookies.set(SESSION_COOKIE, "", { ...options, maxAge: 0 });
    if (store.get(LEGACY_SESSION_COOKIE)?.value) {
      pruneSessions();
      response.cookies.set(LEGACY_SESSION_COOKIE, "", { ...options, maxAge: 0 });
    }
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
