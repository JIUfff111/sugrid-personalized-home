import { browserSessions, requireLogin, type Login } from "@/lib/auth";
import { sessionCookieOptions } from "@/modules/auth/sessions";
import { authFailure, authSuccess, readAuthBody } from "../auth/response";

type Result = { requiresLogin: boolean };

export async function accountAction(request: Request, execute: (login: Login, body: unknown) => Result | Promise<Result>) {
  try {
    const login = await requireLogin();
    const options = sessionCookieOptions(request);
    const result = await execute(login, await readAuthBody(request));
    const response = authSuccess(result);
    if (result.requiresLogin) {
      for (const { name } of await browserSessions()) {
        response.cookies.set(name, "", { ...options, maxAge: 0 });
      }
    }
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
