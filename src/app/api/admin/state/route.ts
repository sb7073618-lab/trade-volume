import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError } from "@/lib/http";
import { getAdminState } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await requireAdmin(req, false);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
