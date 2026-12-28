import { adminResponse } from "@/lib/admin-response";
import { readRental } from "@/modules/rentals/read";
import { writeRental } from "@/modules/rentals/write";

export async function GET(request: Request) {
  return adminResponse(actor => readRental(new URL(request.url).searchParams, actor));
}

export async function POST(request: Request) {
  return adminResponse(async actor => writeRental(actor, "POST", await request.json().catch(() => null)), 201);
}

export async function PATCH(request: Request) {
  return adminResponse(async actor => writeRental(actor, "PATCH", await request.json().catch(() => null)));
}
