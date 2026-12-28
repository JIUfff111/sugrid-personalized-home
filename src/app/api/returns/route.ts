import { adminResponse } from "@/lib/admin-response";
import { readReturns } from "@/modules/returns/read";
import { completeReturn, createReturn } from "@/modules/returns/write";

export async function GET(request: Request) {
  return adminResponse(() => readReturns(new URL(request.url).searchParams));
}

export async function POST(request: Request) {
  return adminResponse(async actor => createReturn(actor, await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return adminResponse(async actor => completeReturn(actor, await request.json().catch(() => null)));
}
