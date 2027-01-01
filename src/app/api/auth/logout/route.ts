import { browserSessions } from "@/lib/auth";
import { revokeBrowserSessions, sessionCookieOptions } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../response";

export async function POST(request: Request) {
  try {
    const options = sessionCookieOptions(request);
    const sessions = await browserSessions();
    if (sessions.length) revokeBrowserSessions(sessions);
    const response = authSuccess({ loggedOut: true });
    for (const { name } of sessions) {
      response.cookies.set(name, "", { ...options, maxAge: 0 });
    }
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
