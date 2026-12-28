import { NextResponse } from "next/server";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { CatalogError } from "@/modules/catalog/create";
import { CatalogConflict, catalogRecord, listCatalog, writeCatalog, type CatalogKind } from "@/modules/catalog/management";

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  if (error instanceof CatalogError) {
    let code: string = ErrorCode.VALIDATION_ERROR;
    if (error instanceof CatalogConflict) code = error.code;
    else if (error.status === 409) code = ErrorCode.DUPLICATE_ENTRY;
    else if (error.status === 404) code = ErrorCode.NOT_FOUND;
    return NextResponse.json(errorResponse(code, error.message), { status: error.status, headers });
  }
  return authErrorResponse(error) ?? NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "目录暂时不可用，请稍后重试"), { status: 500, headers });
}

export function catalogHandlers(kind: CatalogKind) {
  async function GET(request: Request) {
    try {
      await requireRole("admin");
      const params = new URL(request.url).searchParams;
      const id = params.get("id");
      const result = id === null ? listCatalog(kind, params) : { item: catalogRecord(kind, id) };
      return NextResponse.json(successResponse(result), { headers });
    } catch (error) { return failure(error); }
  }

  async function change(request: Request, method: "POST" | "PATCH" | "DELETE") {
    try {
      const actor = await requireRole("admin");
      const body = await request.json().catch(() => null);
      const result = writeCatalog(kind, method, body, actor.id);
      return NextResponse.json(successResponse(result), { status: method === "POST" ? 201 : 200, headers });
    } catch (error) { return failure(error); }
  }

  return {
    GET,
    POST: (request: Request) => change(request, "POST"),
    PATCH: (request: Request) => change(request, "PATCH"),
    DELETE: (request: Request) => change(request, "DELETE"),
  };
}
