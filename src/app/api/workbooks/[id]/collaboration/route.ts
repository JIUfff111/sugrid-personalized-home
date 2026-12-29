import { cellAction, collaboration } from "@/modules/workbooks/collaboration";
import { jsonBody, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(login => collaboration(login, id, new URL(request.url).searchParams));
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => cellAction(login, id, await jsonBody(request, 256 * 1024)));
}
