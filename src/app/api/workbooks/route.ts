import { loginUser, type Login } from "@/lib/auth";
import { invalid, text } from "@/lib/trade";
import { bookTitles, createBook, listBooks } from "@/modules/workbooks/library";
import { limits } from "@/modules/workbooks/model";
import { permission } from "@/modules/workbooks/store";
import { bookName, category, tooLarge } from "@/modules/workbooks/validate";
import { importExcel } from "@/modules/workbooks/xlsx";
import { boundedBody, jsonBody, privateResponse } from "../private-response";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return privateResponse(login => params.has("id") ? bookTitles(login, params.getAll("id")) : listBooks(login, params));
}

async function upload(request: Request, contentType: string, login: Login) {
  const body = await boundedBody(request, limits.file + 16_384);
  const form = await new Response(body, { headers: { "Content-Type": contentType } }).formData().catch(() => invalid("无法读取上传文件"));
  const group = category(form.get("category"));
  permission(loginUser(login), group, "edit");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size || !/\.xlsx$/i.test(file.name)) invalid("请选择有效的 .xlsx 文件");
  if (file.size > limits.file) tooLarge("导入文件不能超过 15 MB");
  const filename = (file.name.split(/[\\/]/).at(-1) || "工作簿.xlsx").slice(-200);
  const name = bookName(form.get("name") || filename.slice(0, -5).slice(0, 120));
  const bytes = Buffer.from(await file.arrayBuffer());
  const { snapshot, warnings } = await importExcel(bytes, name);
  const workbook = createBook(login, { category: group, name, snapshot, operationId: text(form.get("operationId")) || undefined },
    { name: filename, bytes });
  return { workbook, warnings };
}

export function POST(request: Request) {
  const type = request.headers.get("content-type") || "";
  return privateResponse(async login => {
    if (type.startsWith("multipart/form-data")) return upload(request, type, login);
    return createBook(login, await jsonBody(request, limits.snapshot + 16_384));
  }, 201);
}
