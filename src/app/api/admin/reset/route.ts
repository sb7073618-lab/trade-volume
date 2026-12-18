import { NextResponse } from "next/server";
import { passwordConfigured, readCookie, sessionValid, writeAllowed } from "@/lib/auth";
import { getAdminState, resetToday } from "@/lib/growth";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    if (!passwordConfigured()) throw new HttpError(403, "管理通道尚未启用");
    if (!(await sessionValid(readCookie(req.headers.get("cookie"))))) throw new HttpError(401, "请先登录");
    const body = (await readBody(req)) as { confirm?: unknown };
    if (body?.confirm !== true) throw new HttpError(400, "请确认后再归零");
    const now = Date.now();
    await resetToday(now);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
