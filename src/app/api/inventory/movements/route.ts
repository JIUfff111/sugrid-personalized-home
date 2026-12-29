import { csvResponse } from "@/lib/csv";
import { readMovements } from "@/modules/inventory/movements";
import { inventoryResponse } from "../report";

export async function GET(request: Request) {
  return inventoryResponse(user => {
    const result = readMovements(user, new URL(request.url).searchParams);
    return typeof result === "string" ? csvResponse(result, "inventory-movements") : result;
  });
}
