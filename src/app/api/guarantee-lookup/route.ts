import { NextResponse } from "next/server";
import { lookupGuarantee } from "@/lib/guarantee";
import { assertBoundedQuery, jsonError } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    assertBoundedQuery(req);
    enforceRateLimit(req, "guaranteeLookup");
    const query = new URL(req.url).searchParams.get("q");
    const result = await lookupGuarantee(query);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
