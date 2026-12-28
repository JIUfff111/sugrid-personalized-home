import { NextResponse } from "next/server";
import { errorResponse, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { OperationError } from "@/lib/operation";
import { saveWarehouse, warehouseDirectory } from "@/modules/catalog/warehouses";

const headers = { "Cache-Control": "no-store" };

async function handle(request: Request) {
  try {
    const user = await requireRole("admin");
    const method = request.method;
    const data = method === "POST" || method === "PATCH"
      ? saveWarehouse(user.id, method, await request.json().catch(() => null))
      : warehouseDirectory();
    return NextResponse.json(successResponse(data), { headers, status: method === "POST" ? 201 : 200 });
  } catch (error) {
    if (error instanceof OperationError) {
      return NextResponse.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
    }
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error("仓库管理失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse("DATABASE_ERROR", "仓库处理失败，请重试"), { status: 500, headers });
  }
}

export { handle as GET, handle as POST, handle as PATCH };
