import { NextResponse } from "next/server";
import { passwordConfigured, readCookie, sessionValid } from "@/lib/auth";
import { getAdminState } from "@/lib/growth";
import { jsonError } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function requireSession(req: Request): Promise<void> {
  if (!passwordConfigured()) throw new HttpError(403, "管理通道尚未启用");
  const token = readCookie(req.headers.get("cookie"));
  if (!(await sessionValid(token))) throw new HttpError(401, "请先登录");
}

export async function GET(req: Request) {
  try {
    await requireSession(req);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
