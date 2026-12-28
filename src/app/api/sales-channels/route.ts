import { changeChannel, readChannels } from "@/modules/sales/channels";
import { adminResponse } from "@/lib/admin-response";

export async function GET(request: Request) {
  return adminResponse(() => readChannels(new URL(request.url).searchParams));
}

export async function POST(request: Request) {
  return adminResponse(async actor => changeChannel(actor, "POST", await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return adminResponse(async actor => changeChannel(actor, "PATCH", await request.json().catch(() => null)));
}

export async function DELETE(request: Request) {
  return adminResponse(actor => changeChannel(actor, "DELETE", Object.fromEntries(new URL(request.url).searchParams)));
}
