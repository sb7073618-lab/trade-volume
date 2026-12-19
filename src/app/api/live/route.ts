import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { HttpError, validatePublicDate } from "@/lib/validators";
import { getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const nowMs = Date.now();
    const date = validatePublicDate(new URL(req.url).searchParams.get("date"), nowMs);
    const snapshot = await getLiveSnapshot(nowMs, { date });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error);
    console.error("live snapshot failed");
    return NextResponse.json({ error: "数据暂时无法读取" }, { status: 500 });
  }
}
