import { NextResponse } from "next/server";
import { getGuaranteeAdminState, saveGuaranteeCopy } from "@/lib/guarantee";
import { validateGuaranteeCopy } from "@/lib/guarantee-input";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    await saveGuaranteeCopy(validateGuaranteeCopy(await readBody(req)));
    const state = await getGuaranteeAdminState();
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
