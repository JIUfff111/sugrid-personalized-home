import { releaseWhole, wholeLease } from "@/modules/workbooks/collaboration";
import { withBook } from "@/modules/workbooks/store";
import { jsonBody, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(login => withBook(login, id, "read", ({ book }) => ({ version: book.version, lock: book.lock })));
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => wholeLease(login, id, await jsonBody(request)));
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => releaseWhole(login, id, await jsonBody(request)));
}
