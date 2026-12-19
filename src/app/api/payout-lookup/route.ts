import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { lookupPayouts } from "@/lib/payout-lookup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const query = new URL(req.url).searchParams.get("q");
    const result = await lookupPayouts(query);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
