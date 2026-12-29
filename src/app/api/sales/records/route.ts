import { csvResponse } from "@/lib/csv";
import { detail } from "@/modules/sales/cancel";
import { records } from "@/modules/sales/records";
import { adminResponse } from "@/lib/admin-response";

export async function GET(request: Request) {
  return adminResponse(() => {
    const params = new URL(request.url).searchParams;
    const id = params.get("id")?.trim();
    if (id) return detail(id);
    const report = records(params);
    if (typeof report !== "string") return report;
    const view = params.get("view") === "orders" ? "orders" : "machines";
    return csvResponse(report, `sales-${view}`);
  });
}
