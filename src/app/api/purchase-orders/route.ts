import { NextResponse } from "next/server";
import { errorResponse, ErrorCode, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { PurchaseQueryError } from "@/modules/purchases/query";
import { purchaseDetail, purchaseList } from "@/modules/purchases/read";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    await requireRole("admin");
    const params = new URL(request.url).searchParams;
    const id = params.get("id");
    if (id !== null && !id.trim()) throw new PurchaseQueryError("请选择采购单");
    const data = id === null ? purchaseList(params) : purchaseDetail(id.trim());
    if (!data) return NextResponse.json(errorResponse(ErrorCode.NOT_FOUND, "采购单不存在或已删除"), { status: 404, headers });
    return NextResponse.json(successResponse(data), { headers });
  } catch (error) {
    if (error instanceof PurchaseQueryError) {
      return NextResponse.json(errorResponse(ErrorCode.VALIDATION_ERROR, error.message), { status: 400, headers });
    }
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error("采购单读取失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法读取采购单，请稍后重试"), { status: 500, headers });
  }
}
