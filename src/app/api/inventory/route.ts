import { errorResponse, ErrorCode, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireUser } from "@/lib/auth";
import { readInventory } from "@/modules/inventory/read";
import { InventoryQueryError } from "@/modules/inventory/query";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const data = readInventory(user, new URL(request.url).searchParams);
    return Response.json(successResponse(data), { headers });
  } catch (error) {
    if (error instanceof InventoryQueryError) {
      return Response.json(errorResponse(ErrorCode.VALIDATION_ERROR, error.message), { headers, status: 400 });
    }
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error("库存读取失败", error instanceof Error ? error.name : "UnknownError");
    return Response.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法读取库存，请重试"), { headers, status: 500 });
  }
}
