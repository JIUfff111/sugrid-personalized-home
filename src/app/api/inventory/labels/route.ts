import { NextResponse } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { LabelError, readLabels } from "@/modules/labels/read";

const headers = { "Cache-Control": "no-store" };

// This is a read-only batch lookup. IDs travel in the body so a large selection
// is not constrained by URL length or exposed in the browser's history.
export async function POST(request: Request) {
  try {
    const input: unknown = await request.json().catch(() => null);
    const user = await requireRole("admin", "warehouse_manager");
    return NextResponse.json(successResponse(readLabels(user, input)), { headers });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    if (error instanceof LabelError) {
      const code = error.status === 404 ? ErrorCode.NOT_FOUND : ErrorCode.VALIDATION_ERROR;
      const details = error.options ? { templates: error.options } : undefined;
      return NextResponse.json(errorResponse(code, error.message, details), { status: error.status, headers });
    }
    console.error("读取标签数据失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法读取标签，请重试"), { status: 500, headers });
  }
}
