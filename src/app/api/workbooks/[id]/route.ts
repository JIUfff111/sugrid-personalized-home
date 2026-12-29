import { editLibrary } from "@/modules/workbooks/library";
import { limits } from "@/modules/workbooks/model";
import { withBook } from "@/modules/workbooks/store";
import { detail, replaceContents } from "@/modules/workbooks/versions";
import { jsonBody, privateResponse } from "../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(login => withBook(login, id, "read", detail));
}

export async function PUT(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => replaceContents(login, id, await jsonBody(request, limits.snapshot + 16_384), "save"));
}

export async function PATCH(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => editLibrary(login, id, "rename", await jsonBody(request)));
}

export async function DELETE(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => editLibrary(login, id, "recycle", await jsonBody(request)));
}
