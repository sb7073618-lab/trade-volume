import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { beginTotpSetup } from "@/lib/admin-security";
import { requireAdmin } from "@/lib/guard";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await requireAdmin(req, true);
    const setup = await beginTotpSetup();
    const qrSvg = await QRCode.toString(setup.otpauthUrl, {
      type: "svg",
      margin: 1,
      width: 220,
      errorCorrectionLevel: "M",
    });
    return NextResponse.json(
      { secret: setup.secret, otpauthUrl: setup.otpauthUrl, qrSvg },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
