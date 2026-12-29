import { systemUser } from "@/modules/data-management/access";
import { readResource } from "@/modules/data-management/read";
import { deleteRecord, writeRecord } from "@/modules/data-management/write";
import { jsonBody, privateResponse } from "../../private-response";

type Context = { params: Promise<{ resource: string }> };

export function GET(request: Request, context: Context) {
  return privateResponse(async login => readResource(login, (await context.params).resource, new URL(request.url).searchParams));
}

function change(request: Request, context: Context, method: "POST" | "PATCH" | "DELETE") {
  return privateResponse(async login => {
    systemUser(login);
    const { resource } = await context.params;
    const body = await jsonBody(request);
    if (method === "DELETE") return deleteRecord(login, resource, new URL(request.url).searchParams.get("id")?.trim() ?? "", body);
    return writeRecord(login, resource, method, body);
  }, method === "POST" ? 201 : 200);
}

export function POST(request: Request, context: Context) {
  return change(request, context, "POST");
}

export function PATCH(request: Request, context: Context) {
  return change(request, context, "PATCH");
}

export function DELETE(request: Request, context: Context) {
  return change(request, context, "DELETE");
}
