import { getDatabase } from "@/lib/db";

export const dynamic = "force-dynamic";

export function GET() {
  const runtime = {
    version: process.env.SUGRID_APP_VERSION || "development",
    serviceInstance: process.env.SUGRID_SERVICE_INSTANCE || "local",
  };
  const headers = { "Cache-Control": "no-store" };
  try {
    getDatabase({ healthCheck: true }).prepare("SELECT id FROM warehouses LIMIT 1").get();
    return Response.json({ ...runtime, status: "ok", database: "ready" }, { headers });
  } catch {
    return Response.json({ ...runtime, status: "error", database: "unavailable" }, { status: 503, headers });
  }
}
