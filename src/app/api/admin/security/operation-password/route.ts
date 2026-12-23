import { NextResponse } from "next/server";
import { publicAdminSecurity, saveOperationPassword } from "@/lib/admin-security";
import { adminPassword, passwordMatches } from "@/lib/auth";
import { extractClientIp } from "@/lib/client-ip";
import { requireAdmin } from "@/lib/guard";
import { jsonError, readBody } from "@/lib/http";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true, { operationPassword: false });
    const body = (await readBody(req)) as {
      currentLoginPassword?: unknown;
      currentOperationPassword?: unknown;
      nextOperationPassword?: unknown;
      disable?: unknown;
    };
    if (!body || typeof body !== "object") throw new HttpError(400, "请求格式无效");
    await saveOperationPassword({
      ...body,
      loginPasswordMatches: (value) => passwordMatches(value, adminPassword()),
    });
    const state = await publicAdminSecurity(extractClientIp(req));
    return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
