import { systemUser } from "@/modules/data-management/access";
import { commitImport } from "@/modules/data-management/import";
import { jsonBody, privateResponse } from "../../private-response";

export function POST(request: Request) {
  return privateResponse(async login => {
    systemUser(login);
    return commitImport(login, await jsonBody(request, 64 * 1024 * 1024));
  });
}
