import { requireUser } from "@/lib/auth";
import { testMode } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../response";

export async function GET() {
  try {
    return authSuccess({ user: await requireUser(), testMode });
  } catch (error) {
    return authFailure(error);
  }
}
