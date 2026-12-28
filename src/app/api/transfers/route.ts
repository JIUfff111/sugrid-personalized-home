import { actionRequest } from "@/modules/inventory/action-support";
import { advanceTransfer, submitTransfer } from "@/modules/transfers/actions";
import { readTransfers } from "@/modules/transfers/read";

export function GET(request: Request) {
  return actionRequest(request, "transfer", (user, _, params) => readTransfers(user, params));
}

export function POST(request: Request) {
  return actionRequest(request, "transfer", submitTransfer, true);
}

export function PATCH(request: Request) {
  return actionRequest(request, "admin", advanceTransfer);
}
