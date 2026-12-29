import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { assertInventoryView, authErrorResponse, requireUser, type SessionUser } from "@/lib/auth";
import { OperationError } from "@/lib/operation";
import { InventoryQueryError } from "@/modules/inventory/query";

const headers = { "Cache-Control": "no-store" };

export async function inventoryResponse(read: (user: SessionUser) => unknown) {
  try {
    const user = await requireUser();
    assertInventoryView(user);
    const result = await read(user);
    if (result instanceof Response) return result;
    return Response.json(successResponse(result), { headers });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    if (error instanceof InventoryQueryError) {
      return Response.json(errorResponse(ErrorCode.VALIDATION_ERROR, error.message), { headers, status: 400 });
    }
    if (error instanceof OperationError) {
      return Response.json(errorResponse(error.code, error.message, error.details), { headers, status: error.status });
    }
    console.error("库存读取失败", error instanceof Error ? error.name : "UnknownError");
    return Response.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法读取库存，请重试"), { headers, status: 500 });
  }
}
