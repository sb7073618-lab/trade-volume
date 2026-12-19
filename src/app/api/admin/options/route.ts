import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { validateExcludeInternal } from "@/lib/admin-input";
import { HttpError } from "@/lib/validators";
import { getAdminState, saveExcludeInternal } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = (await readBody(req)) as { excludeInternal?: unknown };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    await saveExcludeInternal(validateExcludeInternal(body.excludeInternal));
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
