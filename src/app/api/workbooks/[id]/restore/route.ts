import { editLibrary } from "@/modules/workbooks/library";
import { jsonBody, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => editLibrary(login, id, "restore", await jsonBody(request)));
}
