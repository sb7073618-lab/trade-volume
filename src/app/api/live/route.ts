import { NextResponse } from "next/server";
import { getLiveSnapshot } from "@/lib/growth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const snapshot = await getLiveSnapshot(Date.now());
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("live snapshot failed");
    return NextResponse.json({ error: "数据暂时无法读取" }, { status: 500 });
  }
}
