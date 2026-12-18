import { Dashboard } from "@/components/Dashboard";
import { getLiveSnapshot } from "@/lib/growth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function HomePage() {
  try {
    const initial = await getLiveSnapshot(Date.now());
    return <Dashboard initial={initial} />;
  } catch {
    console.error("home snapshot failed");
    return <Dashboard initial={null} />;
  }
}
