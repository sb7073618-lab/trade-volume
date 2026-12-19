import { NextResponse } from "next/server";
import { writeAllowed } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { HttpError } from "@/lib/validators";
import { getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    if (!writeAllowed(req)) throw new HttpError(403, "请求被拒绝");
    const snapshot = await getLiveSnapshot(Date.now(), { refresh: true });
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
