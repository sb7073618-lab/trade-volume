import { NextResponse } from "next/server";
import {
  adminPassword,
  clientKey,
  createSession,
  passwordConfigured,
  passwordMatches,
  recordFailure,
  requestIsSecure,
  sessionCookie,
  tooManyAttempts,
  writeAllowed,
} from "@/lib/auth";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    if (!passwordConfigured()) throw new HttpError(403, "管理通道尚未启用，暂时无法登录");
    const key = clientKey(req);
    if (await tooManyAttempts(key)) throw new HttpError(429, "尝试过于频繁，请稍后再试");
    const body = (await readBody(req)) as { password?: unknown };
    const input = typeof body?.password === "string" ? body.password : "";
    const expected = adminPassword();
    if (!passwordMatches(input, expected)) {
      await recordFailure(key);
      throw new HttpError(401, "密码错误");
    }
    const session = await createSession();
    const response = NextResponse.json({ ok: true });
    response.headers.set("Set-Cookie", sessionCookie(session.token, requestIsSecure(req)));
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
