import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { validateAddress, validateId, validateMode, validateNote } from "@/lib/admin-input";
import { HttpError } from "@/lib/validators";
import { getAdminState, updateAddress } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = (await readBody(req)) as {
      id?: unknown;
      address?: unknown;
      note?: unknown;
      enabled?: unknown;
      mode?: unknown;
    };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    const id = validateId(body.id);
    const patch: { address?: string; note?: string; enabled?: boolean; mode?: "both" | "inflow" | "outflow" } = {};
    if (body.address !== undefined) patch.address = validateAddress(body.address);
    if (body.note !== undefined) patch.note = validateNote(body.note);
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") throw new HttpError(400, "启用状态无效");
      patch.enabled = body.enabled;
    }
    if (body.mode !== undefined) patch.mode = validateMode(body.mode);
    await updateAddress(id, patch);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
