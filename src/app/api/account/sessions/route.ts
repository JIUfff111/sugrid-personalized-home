import { loginUser, requireLogin } from "@/lib/auth";
import { signOutDevices } from "@/modules/auth/profile";
import { accountAction } from "../action";
import { accountSessions } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../../auth/response";

export async function GET() {
  try {
    const login = await requireLogin();
    const user = loginUser(login);
    return authSuccess({ sessions: accountSessions(user.id, login.id) });
  } catch (error) {
    return authFailure(error);
  }
}

export async function DELETE(request: Request) {
  return accountAction(request, signOutDevices);
}
