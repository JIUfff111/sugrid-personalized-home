import { NextResponse } from "next/server";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { OperationError } from "@/lib/operation";

const headers = { "Cache-Control": "no-store" };

export async function adminResponse(action: (actorId: string) => unknown, status = 200) {
  try {
    const actor = await requireRole("admin");
    const result = await action(actor.id);
    if (result instanceof Response) return result;
    return NextResponse.json(successResponse(result), { status, headers });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    if (error instanceof OperationError) {
      return NextResponse.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
    }
    console.error("业务请求处理失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法处理业务请求，请重试"), { status: 500, headers });
  }
}
