import { NextResponse } from "next/server";
import { HttpError } from "@/lib/validators";

export const MAX_JSON_BODY_BYTES = 800_000;
export const MAX_LOGIN_BODY_BYTES = 4_096;
export const MAX_QUERY_CHARS = 1_024;

export function jsonError(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (error.status === 429 && error.retryAfterSeconds && error.retryAfterSeconds > 0) {
      headers.set("Retry-After", String(Math.ceil(error.retryAfterSeconds)));
    }
    return NextResponse.json({ error: error.message }, { status: error.status, headers });
  }
  console.error("request failed");
  return NextResponse.json(
    { error: "服务暂时不可用" },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}

export function assertBoundedQuery(req: Request, maxChars = MAX_QUERY_CHARS): void {
  const query = new URL(req.url).search;
  if (query.length > maxChars) throw new HttpError(414, "请求参数过长");
}

export async function readBody(req: Request, maxBytes = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "请求格式无效");
  }
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, "请求内容过大");
  }
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "请求内容过大");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "请求格式无效");
  }
}
