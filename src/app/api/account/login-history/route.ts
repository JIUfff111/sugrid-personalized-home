import { requireUser } from "@/lib/auth";
import { loginHistory } from "@/modules/auth/sessions";
import { authFailure, authSuccess } from "../../auth/response";

function pageNumber(value: string | null, fallback: number) {
  const parsed = Number.parseInt(value || "", 10);
  return Number.isSafeInteger(parsed) ? Math.max(1, parsed) : fallback;
}

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const params = new URL(request.url).searchParams;
    const page = pageNumber(params.get("page"), 1);
    const pageSize = Math.min(100, pageNumber(params.get("pageSize"), 20));
    return authSuccess(loginHistory(user.id, page, pageSize));
  } catch (error) {
    return authFailure(error);
  }
}
