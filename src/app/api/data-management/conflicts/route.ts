import { serialHistory } from "@/modules/data-management/read";
import { privateResponse } from "../../private-response";

export function GET(request: Request) {
  return privateResponse(login => serialHistory(login, new URL(request.url).searchParams));
}
