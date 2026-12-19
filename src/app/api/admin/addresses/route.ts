import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { validateAddressList, validateMode, validateNote } from "@/lib/admin-input";
import { HttpError } from "@/lib/validators";
import { addAddresses, getAdminState } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const body = (await readBody(req)) as { addresses?: unknown; note?: unknown; mode?: unknown };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    const addresses = validateAddressList(body.addresses);
    const note = validateNote(body.note);
    const mode = body.mode === undefined ? "both" : validateMode(body.mode);
    await addAddresses(addresses, note, mode);
    const state = await getAdminState(Date.now());
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
