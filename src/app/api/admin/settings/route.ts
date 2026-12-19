import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { validateSettings } from "@/lib/validators";
import { getAdminState, saveSettings } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const settings = validateSettings(await readBody(req));
    await saveSettings(settings);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
