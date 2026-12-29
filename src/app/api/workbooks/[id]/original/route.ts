import { getOriginal } from "@/modules/workbooks/library";
import { binaryFile, privateResponse } from "../../../private-response";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const { id } = await context.params;
  return privateResponse(login => {
    const { bytes, name } = getOriginal(login, id);
    return binaryFile(bytes, name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });
}
