import { readInventory } from "@/modules/inventory/read";
import { inventoryResponse } from "./report";

export async function GET(request: Request) {
  return inventoryResponse(user => readInventory(user, new URL(request.url).searchParams));
}
