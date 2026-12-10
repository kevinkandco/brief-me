import { notFound } from "next/navigation";
import Link from "next/link";
import { prep } from "@/lib/prep";
import { getProfile } from "@/lib/db";
import { Nav } from "../../nav";
import { loadToday } from "@/lib/today";
import { PrepPage } from "./view";
import { FocusPrep } from "./focusprep";

export const dynamic = "force-dynamic";

/**
 * A meeting prep on its own page: the phone layout (Paper Pa13 D) and, with ?focus=1, Focus switched to prep
 * for a call (K). On desktop the same prep usually opens in the right panel instead (?prep= on home/Calendar).
 */
export default async function PrepRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ focus?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const p = await prep(id);
  if (!p) notFound();
  const profile = await getProfile();
  const lead = profile.prep_lead_min ?? 10;
  if (sp.focus) return <FocusPrep p={p} lead={lead} />;
  const t = await loadToday();
  return (
    <main className="shell pp-page">
      <Nav on="calendar" profile={t.profile} score={t.score} counts={{ needs: t.items.length, waiting: t.waitingRows.length, next: null }} />
      <p className="pp-back"><Link href="/calendar">‹ Calendar</Link></p>
      <PrepPage p={p} />
    </main>
  );
}
