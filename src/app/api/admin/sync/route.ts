import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError } from "@/lib/http";
import { getAdminState, getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    await getLiveSnapshot(Date.now(), { refresh: true });
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
