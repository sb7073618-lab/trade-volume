import { NextResponse } from "next/server";
import { deleteGuaranteePlatform, getGuaranteeAdminState } from "@/lib/guarantee";
import { validateGuaranteeId } from "@/lib/guarantee-input";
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
    await deleteGuaranteePlatform(validateGuaranteeId(body.id));
    const state = await getGuaranteeAdminState();
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
