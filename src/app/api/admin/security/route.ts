import { NextResponse } from "next/server";
import { publicAdminSecurity } from "@/lib/admin-security";
import { extractClientIp } from "@/lib/client-ip";
import { requireAdmin } from "@/lib/guard";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await requireAdmin(req, false);
    const state = await publicAdminSecurity(extractClientIp(req));
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
