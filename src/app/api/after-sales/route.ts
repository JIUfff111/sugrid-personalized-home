import { adminResponse } from "@/lib/admin-response";
import { readService } from "@/modules/after-sales/read";
import { changeTicket, createTicket } from "@/modules/after-sales/write";

export async function GET(request: Request) {
  return adminResponse(() => readService(new URL(request.url).searchParams));
}

export async function POST(request: Request) {
  return adminResponse(async actor => createTicket(actor, await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return adminResponse(async actor => changeTicket(actor, await request.json().catch(() => null)));
}
