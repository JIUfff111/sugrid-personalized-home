import { requireRole } from "@/lib/auth";
import { alerts } from "@/modules/dashboard/alerts";
import { dashboardResponse } from "../dashboard/response";

export async function GET() {
  return dashboardResponse(async () => alerts(await requireRole("admin", "warehouse_manager")));
}
