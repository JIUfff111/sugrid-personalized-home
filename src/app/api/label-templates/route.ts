import { NextResponse } from "next/server";
import { authErrorResponse, requireRole } from "@/lib/auth";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { listDesigns, writeDesign } from "@/modules/labels/manage";
import { designSample, LabelError } from "@/modules/labels/read";

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  const denied = authErrorResponse(error);
  if (denied) return denied;
  if (error instanceof LabelError && error.status < 500) {
    const code = error.status === 404 ? ErrorCode.NOT_FOUND : error.status === 409 ? "CONFLICT" : ErrorCode.VALIDATION_ERROR;
    return NextResponse.json(errorResponse(code, error.message), { status: error.status, headers });
  }
  console.error("标签模板操作失败", error instanceof Error ? error.name : "UnknownError");
  return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法处理模板，请重试"), { status: 500, headers });
}

export async function GET(request: Request) {
  try {
    const user = await requireRole("admin", "warehouse_manager");
    const sample = new URL(request.url).searchParams.get("sample") === "1";
    return NextResponse.json(successResponse(sample ? designSample(user) : listDesigns(user)), { headers });
  } catch (error) { return failure(error); }
}

async function save(method: "POST" | "PATCH" | "DELETE", request: Request) {
  try {
    const user = await requireRole("admin");
    const input = method === "DELETE" ? Object.fromEntries(new URL(request.url).searchParams) : await request.json().catch(() => null);
    const result = writeDesign(user, method, input);
    return NextResponse.json(successResponse(result), { status: method === "POST" ? 201 : 200, headers });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) { return save("POST", request); }
export async function PATCH(request: Request) { return save("PATCH", request); }
export async function DELETE(request: Request) { return save("DELETE", request); }
