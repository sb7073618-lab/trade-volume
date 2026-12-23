import { NextResponse } from "next/server";
import { assertAdminIp } from "@/lib/admin-security";
import { clearCookie, destroySession, readCookie, requestIsSecure, writeAllowed } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await assertAdminIp(req);
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    const token = readCookie(req.headers.get("cookie"));
    await destroySession(token);
    const response = NextResponse.json({ ok: true });
    response.headers.set("Set-Cookie", clearCookie(requestIsSecure(req)));
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
