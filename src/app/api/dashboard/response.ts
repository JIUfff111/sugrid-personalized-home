import { NextResponse } from "next/server";
import { errorResponse, ErrorCode, successResponse } from "@/lib/api-helpers";
import { authErrorResponse } from "@/lib/auth";
import { DashboardPeriodError } from "@/modules/dashboard/period";

const headers = { "Cache-Control": "no-store" };

export async function dashboardResponse<T>(query: () => Promise<T>) {
  try {
    return NextResponse.json(successResponse(await query()), { headers });
  } catch (error) {
    if (error instanceof DashboardPeriodError) {
      return NextResponse.json(errorResponse(ErrorCode.VALIDATION_ERROR, error.message), { status: 400, headers });
    }
    const denied = authErrorResponse(error);
    if (denied) return denied;
    console.error("首页数据读取失败", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "暂时无法读取数据，请稍后重试"), { status: 500, headers });
  }
}
