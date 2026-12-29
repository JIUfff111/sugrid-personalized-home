import { readAnalysis } from "@/modules/inventory/analysis";
import { inventoryResponse } from "../report";

export async function GET(request: Request) {
  return inventoryResponse(user => readAnalysis(user, new URL(request.url).searchParams));
}
