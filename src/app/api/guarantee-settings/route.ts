import { NextResponse } from "next/server";
import { getGuaranteeCopy } from "@/lib/guarantee";
import { assertBoundedQuery, jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    assertBoundedQuery(req);
    const copy = await getGuaranteeCopy();
    return NextResponse.json(copy, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
