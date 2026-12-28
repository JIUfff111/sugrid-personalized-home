import { NextResponse } from "next/server";
import { OperationError } from "@/lib/operation";
import { errorResponse, ErrorCode, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { PurchaseQueryError } from "@/modules/purchases/query";
import { purchaseDetail, purchaseList } from "@/modules/purchases/read";
import { PurchaseError } from "@/modules/purchases/validation";
import { writePurchase } from "@/modules/purchases/write";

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

async function mutate(request: Request, method: "POST" | "PATCH" | "DELETE") {
  try {
    const actor = await requireRole("admin");
    const input: unknown = await request.json().catch(() => null);
    const receipt = writePurchase(method, input, actor.id, new URL(request.url).searchParams.get("id"));
    return NextResponse.json(successResponse(receipt), { status: method === "POST" ? 201 : 200, headers });
  } catch (error) {
    if (error instanceof PurchaseError || error instanceof OperationError) {
      return NextResponse.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
    }
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error("采购写入失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "采购处理失败，请使用原操作重试"), { status: 500, headers });
  }
}

export function POST(request: Request) { return mutate(request, "POST"); }
export function PATCH(request: Request) { return mutate(request, "PATCH"); }
export function DELETE(request: Request) { return mutate(request, "DELETE"); }
