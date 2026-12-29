import { NextResponse } from "next/server";
import { authErrorResponse } from "@/lib/auth";
import { errorResponse, ErrorCode, successResponse } from "@/lib/api-helpers";
import { OperationError } from "@/lib/operation";
import { UsernameTaken } from "@/modules/auth/accounts";
import { UserValidationError } from "@/modules/auth/identity";

const headers = { "Cache-Control": "no-store" };

export async function readAuthBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new UserValidationError("请求内容格式不正确");
  }
}

export function authSuccess<T>(data: T, status = 200) {
  return NextResponse.json(successResponse(data), { status, headers });
}

export function authFailure(error: unknown) {
  if (error instanceof OperationError) {
    return NextResponse.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
  }
  if (error instanceof UserValidationError) {
    return NextResponse.json(errorResponse(ErrorCode.VALIDATION_ERROR, error.message), { status: 400, headers });
  }
  if (error instanceof UsernameTaken) {
    return NextResponse.json(errorResponse(ErrorCode.DUPLICATE_ENTRY, error.message), { status: 409, headers });
  }
  const denied = authErrorResponse(error);
  if (denied) return denied;
  console.error("认证服务异常", error instanceof Error ? error.name : "UnknownError");
  return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "认证服务暂时不可用，请稍后重试"), { status: 500, headers });
}
