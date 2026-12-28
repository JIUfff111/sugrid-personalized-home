import { cookies } from "next/headers";
import { revokeSession, sessionCookieOptions, SESSION_COOKIE } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../response";

export async function POST(request: Request) {
  try {
    const options = sessionCookieOptions(request);
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (token) revokeSession(token);
    const response = authSuccess({ loggedOut: true });
    response.cookies.set(SESSION_COOKIE, "", { ...options, maxAge: 0 });
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
