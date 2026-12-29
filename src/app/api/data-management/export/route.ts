import { exportResource } from "@/modules/data-management/read";
import { binaryFile, privateResponse } from "../../private-response";

export function GET(request: Request) {
  return privateResponse(login => {
    const result = exportResource(login, new URL(request.url).searchParams);
    const file = binaryFile(new TextEncoder().encode(result.body), result.fileName, result.mime + "; charset=utf-8");
    file.headers.set("X-Export-SHA256", result.sha);
    return file;
  });
}
