import { requireRole } from "@/lib/auth";
import { dashboard } from "@/modules/dashboard/overview";
import { dashboardResponse } from "./response";

export async function GET(request: Request) {
  return dashboardResponse(async () => dashboard(await requireRole("admin"), new URL(request.url).searchParams));
}
