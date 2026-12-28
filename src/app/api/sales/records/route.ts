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
    return new Response(report, { headers: {
      "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="sales-${view}.csv"`,
    } });
  });
}
