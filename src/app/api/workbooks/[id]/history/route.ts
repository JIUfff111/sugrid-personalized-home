import { history, replaceContents } from "@/modules/workbooks/versions";
import { jsonBody, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(login => history(login, id, new URL(request.url).searchParams));
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => replaceContents(login, id, await jsonBody(request), "restore"));
}
