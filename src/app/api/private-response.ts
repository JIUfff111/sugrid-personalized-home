import { NextResponse } from "next/server";
import { ErrorCode, errorResponse, successResponse } from "@/lib/api-helpers";
import { authErrorResponse, requireLogin, type Login } from "@/lib/auth";
import { OperationError } from "@/lib/operation";
import { invalid, object } from "@/lib/trade";

const headers = { "Cache-Control": "private, no-store" };

export async function privateResponse(run: (login: Login) => unknown, status = 200) {
  try {
    const result = await run(await requireLogin());
    if (result instanceof Response) return result;
    return NextResponse.json(successResponse(result), { status, headers });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    if (error instanceof OperationError) {
      return NextResponse.json(errorResponse(error.code, error.message, error.details), { status: error.status, headers });
    }
    console.error("业务操作异常", error instanceof Error ? error.name : "UnknownError");
    return NextResponse.json(errorResponse(ErrorCode.DATABASE_ERROR, "服务暂时不可用，请稍后重试"), { status: 500, headers });
  }
}

export async function boundedBody(request: Request, max: number) {
  const tooLarge = new OperationError("提交内容超出大小限制，请拆分后重试", 413, "PAYLOAD_TOO_LARGE");
  if (Number(request.headers.get("content-length")) > max) throw tooLarge;
  const stream = request.body?.getReader();
  if (!stream) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    length += value.length;
    if (length > max) {
      await stream.cancel().catch(() => undefined);
      throw tooLarge;
    }
    parts.push(value);
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.length;
  }
  return body;
}

export async function jsonBody(request: Request, limit = 128 * 1024) {
  const bytes = await boundedBody(request, limit);
  if (!bytes.length) return {};
  let fields: unknown;
  try { fields = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { invalid("无法识别提交内容，请重新核对"); }
  if (!object(fields)) invalid("请提交有效的表单");
  return fields;
}

export function binaryFile(bytes: Uint8Array, filename: string, type: string, warnings: string[] = []) {
  const name = filename.replace(/[\\/:*?"<>|]/g, "-").trim() || "download";
  return new Response(new Uint8Array(bytes), { headers: {
    ...headers, "Content-Type": type, "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name).replaceAll("'", "%27"),
    "X-Content-Type-Options": "nosniff", "X-Export-Warnings": encodeURIComponent(JSON.stringify(warnings)),
  } });
}
