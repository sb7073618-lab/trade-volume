import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AdminConsole } from "@/components/AdminConsole";
import { LoginScreen } from "@/components/LoginScreen";
import { passwordConfigured, sessionValid } from "@/lib/auth";
import { getAdminState } from "@/lib/growth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: "配置管理",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  if (!passwordConfigured()) return <LoginScreen configured={false} />;
  const store = await cookies();
  const token = store.get("lv_session")?.value ?? "";
  if (!(await sessionValid(token))) return <LoginScreen configured />;
  const state = await getAdminState(Date.now());
  return <AdminConsole initial={state} />;
}
