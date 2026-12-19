import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { forbidden } from "next/navigation";
import { AdminConsole } from "@/components/AdminConsole";
import { LoginScreen } from "@/components/LoginScreen";
import { assertAdminIpValue, totpRequiredForLogin } from "@/lib/admin-security";
import { passwordConfigured, sessionValid } from "@/lib/auth";
import { extractClientIpFromHeaders } from "@/lib/client-ip";
import { getAdminState } from "@/lib/volume";
import { HttpError } from "@/lib/validators";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: "配置管理",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const headerStore = await headers();
  try {
    await assertAdminIpValue(extractClientIpFromHeaders(headerStore));
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) forbidden();
    throw error;
  }
  if (!passwordConfigured()) return <LoginScreen configured={false} />;
  const store = await cookies();
  const token = store.get("lv_session")?.value ?? "";
  const totpRequired = await totpRequiredForLogin();
  if (!(await sessionValid(token))) return <LoginScreen configured totpRequired={totpRequired} />;
  const state = await getAdminState(Date.now());
  return <AdminConsole initial={state} />;
}
