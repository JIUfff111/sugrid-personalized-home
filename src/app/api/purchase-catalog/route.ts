import { NextResponse } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { purchaseCatalog } from "@/modules/catalog/read";
import { CatalogError, createCatalogItem } from "@/modules/catalog/create";

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  if (error instanceof CatalogError) {
    const code = error.status === 409 ? ErrorCode.DUPLICATE_ENTRY : ErrorCode.VALIDATION_ERROR;
    return NextResponse.json(errorResponse(code, error.message), { headers, status: error.status });
  }
  return authErrorResponse(error) ?? NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "采购资料暂时不可用，请重试"), { headers, status: 500 });
}

export async function GET() {
  try {
    await requireRole("admin");
    return NextResponse.json(successResponse(purchaseCatalog()), { headers });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const actor = await requireRole("admin");
    const body = await request.json().catch(() => null);
    return NextResponse.json(successResponse(createCatalogItem(body, actor.id)), { headers, status: 201 });
  } catch (error) { return failure(error); }
}
