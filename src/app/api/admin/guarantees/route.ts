import { NextResponse } from "next/server";
import { createGuaranteePlatform, getGuaranteeAdminState } from "@/lib/guarantee";
import { validateGuaranteePlatform } from "@/lib/guarantee-input";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await requireAdmin(req, false);
    const state = await getGuaranteeAdminState();
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = await readBody(req);
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    await createGuaranteePlatform(validateGuaranteePlatform(body));
    const state = await getGuaranteeAdminState();
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
