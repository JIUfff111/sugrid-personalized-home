import { actionRequest } from "@/modules/inventory/action-support";
import { readEdit, saveEdit } from "@/modules/inventory/edit";

export function GET(request: Request) {
  return actionRequest(request, "view", (user, _, params) => readEdit(user, params.get("inventoryId")?.trim() ?? ""));
}

export function POST(request: Request) {
  return actionRequest(request, "edit", (user, body) => saveEdit(user, body, "edit"));
}
