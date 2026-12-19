import { NextResponse } from "next/server";
import { writeAllowed } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { HttpError, validatePublicDate } from "@/lib/validators";
import { getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    const nowMs = Date.now();
    const date = validatePublicDate(new URL(req.url).searchParams.get("date"), nowMs);
    const snapshot = await getLiveSnapshot(nowMs, { refresh: true, date });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
