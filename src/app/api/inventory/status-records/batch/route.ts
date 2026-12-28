import { actionRequest } from "@/modules/inventory/action-support";
import { handleStatus } from "@/modules/inventory/status-actions";

export function POST(request: Request) {
  return actionRequest(request, "admin", handleStatus);
}
