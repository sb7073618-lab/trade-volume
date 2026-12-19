import { NextResponse } from "next/server";
import { getGuaranteeAdminState, updateGuaranteePlatform } from "@/lib/guarantee";
import { validateGuaranteeId, validateGuaranteePlatform } from "@/lib/guarantee-input";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = (await readBody(req)) as { id?: unknown };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    const id = validateGuaranteeId(body.id);
    await updateGuaranteePlatform(id, validateGuaranteePlatform(body));
    const state = await getGuaranteeAdminState();
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
