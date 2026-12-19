import { NextResponse } from "next/server";
import { disableTotp, publicAdminSecurity } from "@/lib/admin-security";
import { extractClientIp } from "@/lib/client-ip";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = (await readBody(req)) as { code?: unknown };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    await disableTotp(body.code);
    const state = await publicAdminSecurity(extractClientIp(req));
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
