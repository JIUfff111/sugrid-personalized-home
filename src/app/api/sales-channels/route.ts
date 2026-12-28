import { changeChannel, readChannels } from "@/modules/sales/channels";
import { salesResponse } from "../sales/response";

export async function GET(request: Request) {
  return salesResponse(() => readChannels(new URL(request.url).searchParams));
}

export async function POST(request: Request) {
  return salesResponse(async actor => changeChannel(actor, "POST", await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return salesResponse(async actor => changeChannel(actor, "PATCH", await request.json().catch(() => null)));
}

export async function DELETE(request: Request) {
  return salesResponse(actor => changeChannel(actor, "DELETE", Object.fromEntries(new URL(request.url).searchParams)));
}
