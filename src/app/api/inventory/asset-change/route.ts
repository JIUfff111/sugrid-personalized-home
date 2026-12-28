import { actionRequest } from "@/modules/inventory/action-support";
import { saveEdit } from "@/modules/inventory/edit";

export function POST(request: Request) {
  return actionRequest(request, "asset", (user, body) => saveEdit(user, body, "asset"));
}
