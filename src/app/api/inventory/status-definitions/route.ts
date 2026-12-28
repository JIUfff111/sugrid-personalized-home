import { actionRequest } from "@/modules/inventory/action-support";
import { definitions, saveDefinition } from "@/modules/inventory/status-definitions";

export function GET(request: Request) {
  return actionRequest(request, "view", (user, _, params) => ({ items: definitions(user, params.get("active") === "1") }));
}

export function POST(request: Request) {
  return actionRequest(request, "admin", (user, body) => saveDefinition(user, body, false), true);
}

export function PATCH(request: Request) {
  return actionRequest(request, "admin", (user, body) => saveDefinition(user, body, true));
}
