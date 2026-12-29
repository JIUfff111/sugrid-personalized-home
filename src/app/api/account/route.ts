import { requireUser } from "@/lib/auth";
import { updateProfile } from "@/modules/auth/profile";
import { authFailure, authSuccess } from "../auth/response";
import { accountAction } from "./action";

export async function GET() {
  try {
    return authSuccess({ user: await requireUser() });
  } catch (error) {
    return authFailure(error);
  }
}

export async function PATCH(request: Request) {
  return accountAction(request, updateProfile);
}
