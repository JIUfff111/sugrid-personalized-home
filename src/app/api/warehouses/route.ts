import { requireUser } from "@/lib/auth";
import { warehouseOptions } from "@/modules/dashboard/overview";
import { dashboardResponse } from "../dashboard/response";

export async function GET(request: Request) {
  return dashboardResponse(async () => warehouseOptions(await requireUser(), new URL(request.url).searchParams));
}
