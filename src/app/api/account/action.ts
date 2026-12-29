import { requireLogin, type Login } from "@/lib/auth";
import { SESSION_COOKIE, sessionCookieOptions } from "@/modules/auth/sessions";
import { authFailure, authSuccess, readAuthBody } from "../auth/response";

type Result = { requiresLogin: boolean };

export async function accountAction(request: Request, execute: (login: Login, body: unknown) => Result | Promise<Result>) {
  try {
    const login = await requireLogin();
    const options = sessionCookieOptions(request);
    const result = await execute(login, await readAuthBody(request));
    const response = authSuccess(result);
    if (result.requiresLogin) response.cookies.set(SESSION_COOKIE, "", { ...options, maxAge: 0 });
    return response;
  } catch (error) {
    return authFailure(error);
  }
}
