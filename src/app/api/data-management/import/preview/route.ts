import { systemUser } from "@/modules/data-management/access";
import { previewImport } from "@/modules/data-management/import";
import { jsonBody, privateResponse } from "../../../private-response";

export function POST(request: Request) {
  return privateResponse(async login => {
    systemUser(login);
    return previewImport(login, await jsonBody(request, 64 * 1024 * 1024));
  });
}
