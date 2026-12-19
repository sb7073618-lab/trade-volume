import { NextResponse } from "next/server";
import { assertBoundedQuery, jsonError } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { validatePublicDate } from "@/lib/validators";
import { getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    assertBoundedQuery(req);
    enforceRateLimit(req, "live");
    const nowMs = Date.now();
    const date = validatePublicDate(new URL(req.url).searchParams.get("date"), nowMs);
    const snapshot = await getLiveSnapshot(nowMs, { date });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
