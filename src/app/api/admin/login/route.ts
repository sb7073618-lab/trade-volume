import { NextResponse } from "next/server";
import { assertAdminIp, totpRequiredForLogin, verifyLoginTotp } from "@/lib/admin-security";
import {
  adminPassword,
  clearFailures,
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
import { jsonError, MAX_LOGIN_BODY_BYTES, readBody } from "@/lib/http";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";
import { loginLockStatus, recordLoginFailure, recordLoginSuccess } from "@/lib/rate-limit";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function rejectLogin(key: string, message: string): Promise<never> {
  await recordFailure(key);
  const afterFail = recordLoginFailure(key);
  if (!afterFail.allowed) throw new HttpError(429, RATE_LIMIT_MESSAGE, afterFail.retryAfterSec);
  throw new HttpError(401, message);
}

export async function POST(req: Request) {
  try {
    await assertAdminIp(req);
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    if (!passwordConfigured()) throw new HttpError(403, "管理通道尚未启用，暂时无法登录");
    const key = clientKey(req);
    const locked = loginLockStatus(key);
    if (!locked.allowed || (await tooManyAttempts(key))) {
      const retryAfter = locked.retryAfterSec || 15 * 60;
      throw new HttpError(429, RATE_LIMIT_MESSAGE, retryAfter);
    }
    const body = (await readBody(req, MAX_LOGIN_BODY_BYTES)) as { password?: unknown; totp?: unknown };
    const input = typeof body?.password === "string" ? body.password : "";
    const expected = adminPassword();
    if (!passwordMatches(input, expected)) {
      await rejectLogin(key, "密码错误");
    }
    if (await totpRequiredForLogin()) {
      const totp = typeof body?.totp === "string" || typeof body?.totp === "number" ? String(body.totp) : "";
      if (!(await verifyLoginTotp(totp))) {
        await rejectLogin(key, "谷歌验证码错误");
      }
    }
    recordLoginSuccess(key);
    await clearFailures(key);
    const session = await createSession();
    const response = NextResponse.json({ ok: true });
    response.headers.set("Set-Cookie", sessionCookie(session.token, requestIsSecure(req)));
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
