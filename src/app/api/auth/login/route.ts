import { signIn } from "@/modules/auth/identity";
import { requestDevice, revokeSession, sessionCookieOptions, SESSION_COOKIE, testMode } from "@/modules/auth/sessions";
import { authFailure, authSuccess, readAuthBody } from "../response";

export async function POST(request: Request) {
  try {
    const options = sessionCookieOptions(request);
    const { user, token } = await signIn(await readAuthBody(request), requestDevice(request));
    try {
      const response = authSuccess({ user, testMode });
      response.cookies.set(SESSION_COOKIE, token, options);
      return response;
    } catch (error) {
      revokeSession(token);
      throw error;
    }
  } catch (error) {
    return authFailure(error);
  }
}
