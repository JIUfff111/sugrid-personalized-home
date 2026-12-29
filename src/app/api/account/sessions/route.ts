import { cookies } from "next/headers";
import { requireUser } from "@/lib/auth";
import { signOutDevices } from "@/modules/auth/profile";
import { accountAction } from "../action";
import { accountSessions, SESSION_COOKIE } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../../auth/response";

export async function GET() {
  try {
    const user = await requireUser();
    const token = (await cookies()).get(SESSION_COOKIE)!.value;
    return authSuccess({ sessions: accountSessions(user.id, token) });
  } catch (error) {
    return authFailure(error);
  }
}

export async function DELETE(request: Request) {
  return accountAction(request, signOutDevices);
}
