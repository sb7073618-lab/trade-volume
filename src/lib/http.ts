import { NextResponse } from "next/server";
import { HttpError } from "@/lib/validators";

export function jsonError(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("request failed");
  return NextResponse.json({ error: "服务暂时不可用" }, { status: 500 });
}

export async function readBody(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "请求格式无效");
  }
  const text = await req.text();
  if (text.length > 800000) throw new HttpError(413, "请求内容过大");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "请求格式无效");
  }
}
