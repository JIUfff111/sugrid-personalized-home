import { cancelSale, detail } from "@/modules/sales/cancel";
import { saleDesk } from "@/modules/sales/lookup";
import { createSale } from "@/modules/sales/write";
import { adminResponse } from "@/lib/admin-response";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id")?.trim();
  return adminResponse(() => id ? detail(id) : saleDesk(params));
}

export async function POST(request: Request) {
  return adminResponse(async actor => createSale(actor, await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return adminResponse(async actor => cancelSale(actor, await request.json().catch(() => null)));
}
