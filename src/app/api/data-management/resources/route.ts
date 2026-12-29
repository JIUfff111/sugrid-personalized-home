import { catalog } from "@/modules/data-management/read";
import { privateResponse } from "../../private-response";

export function GET() {
  return privateResponse(catalog);
}
