import { csvResponse } from "@/lib/csv";
import { exportInventory } from "@/modules/inventory/export";
import { inventoryResponse } from "../report";

export async function POST(request: Request) {
  return inventoryResponse(async user => {
    const report = exportInventory(user, await request.json().catch(() => null));
    return typeof report === "string" ? csvResponse(report, "inventory") : report;
  });
}
