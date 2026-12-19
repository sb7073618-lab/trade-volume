import type { Metadata } from "next";
import { Dashboard } from "@/components/Dashboard";
import { DEFAULT_SITE_TITLE, siteTitle } from "@/lib/site-title";
import { getDisplayTitle, getLiveSnapshot } from "@/lib/volume";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function generateMetadata(): Promise<Metadata> {
  try {
    return { title: siteTitle(await getDisplayTitle()) };
  } catch {
    return { title: DEFAULT_SITE_TITLE };
  }
}

export default async function HomePage() {
  try {
    const initial = await getLiveSnapshot(Date.now());
    return <Dashboard initial={initial} />;
  } catch {
    console.error("home snapshot failed");
    return <Dashboard initial={null} />;
  }
}
