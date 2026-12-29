import { limits } from "@/modules/workbooks/model";
import { validateSnapshot } from "@/modules/workbooks/validate";
import { exportSnapshot } from "@/modules/workbooks/library";
import { withBook } from "@/modules/workbooks/store";
import { exportExcel } from "@/modules/workbooks/xlsx";
import { binaryFile, jsonBody, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

async function handle(request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(async login => {
    const local = request.method === "POST";
    const book = withBook(login, id, "download", context => context.book);
    const { snapshot, name } = local
      ? { snapshot: validateSnapshot((await jsonBody(request, limits.snapshot + 16_384)).snapshot), name: book.name + "-未保存副本.xlsx" }
      : exportSnapshot(login, id, new URL(request.url).searchParams.get("version"));
    const { bytes, warnings } = await exportExcel(snapshot);
    return withBook(login, id, "download", () => binaryFile(bytes, name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", warnings));
  });
}

export { handle as GET, handle as POST };
