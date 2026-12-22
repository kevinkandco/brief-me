import Link from "next/link";
import { Nav } from "../nav";
import { Rows, Calls } from "../rows";
import { WhatNext } from "../whatnext";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { InterruptCard, type InterruptEv } from "../interrupt";
import { fmtTime } from "@/lib/away";
import { sql, USER_ID } from "@/lib/db";
import { ago, loadToday, plural } from "@/lib/today";
import { focusRank } from "@/lib/focus";
import { sideMusic } from "@/lib/spotify";
import { asks as loadAsks } from "@/lib/calls";
import { nextFocusInfo, loadFocusPrefs } from "@/lib/nextfocus";

export const dynamic = "force-dynamic";

/** Triage: always one by one. Decide each thing once, then What next leads into focus or away. The list of what needs you lives on home and in the brief. */
export default async function Triage({ searchParams }: { searchParams: Promise<{ item?: string; one?: string; only?: string }> }) {
  const { item, only } = await searchParams;
  const t = await loadToday();
  const { profile, rowCalls, away } = t;
  // Opened from a Slipping or Coming up row in the brief: that item leads, then the usual queue.
  const extra = item ? [...t.slipping, ...t.ahead].filter((i) => i.id === item) : [];
  const items = [...extra, ...t.items.filter((i) => !extra.some((x) => x.id === i.id))];
  // "Just the urgent ones" from the brief's Triage choice.
  const urgentOnly = only === "urgent";
  const queue = urgentOnly ? items.filter((i) => i.urgency === "now" || focusRank(i.context) !== null) : items;
  // Landed from a phone alert: show why it broke through, and ask whether it was worth it.
  const [ev] = item ? await sql()<{ id: string; type: string; summary: string; reason: string | null; created_at: Date; grade: "right" | "wrong" | null }[]>`
    select id, type, summary, reason, created_at, grade from events
    where user_id = ${USER_ID} and loop_id = ${item} and type in ('notified','would_interrupt')
    order by created_at desc limit 1` : [];
  const intr: InterruptEv | null = ev ? { id: ev.id, type: ev.type, summary: ev.summary, reason: ev.reason, when: ago(ev.created_at), grade: ev.grade } : null;
  const live = away?.live ? away.session : null;
  const canSend = !!(await gmailConnected().catch(() => null));
  // A few emails I wasn't sure about, asked after everything that needs you.
  const [nfi, fprefs, music, asks] = await Promise.all([
    nextFocusInfo().catch(() => null), loadFocusPrefs().catch(() => null), sideMusic("triage", live?.mode ?? null),
    queue.length && !urgentOnly ? loadAsks().catch((e) => { console.error("asks", (e as Error).message); return []; }) : [],
  ]);
  const nf = nfi ? { ...nfi, files: !!fprefs?.task_tool } : null;
  return (
    <main className="shell">
      <Nav on="today" profile={profile} crumb={[{ label: "Triage" }]} />
      {intr ? <InterruptCard ev={intr} mode={live?.mode ?? null} untilLabel={live?.planned_until ? fmtTime(live.planned_until) : null} /> : null}
      <div className="b-eyebrow">Triage</div>
      <h1 className="h-page">{queue.length ? `${plural(queue.length, urgentOnly ? "urgent thing" : "thing needs", urgentOnly ? "urgent things" : "things need")}${urgentOnly ? "" : " you"}` : "Nothing needs you"}</h1>
      {queue.length
        ? <p className="sub">Reply, mark it done, push it to later, or dismiss it. <Link className="teach" href="/learn#how">Each choice teaches me ›</Link></p>
        : <p className="sub">Go do something else. I&apos;ll hold anything that can wait.</p>}

      <div style={{ marginTop: 18 }}>
        {/* Always mounted: the page refreshes itself during triage, and an empty queue must not wipe the end card. */}
        {<Rows keepMounted items={queue} focus={item} asks={asks} triage={queue.length + asks.length > 1} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} nf={nf} music={music} end={live ? null : <WhatNext rest={urgentOnly ? items.length - queue.length : 0} prep={t.upNext ? { id: t.upNext.id, title: t.upNext.title } : null} />} />}
        <Calls calls={rowCalls} />
      </div>

      <footer className="b-end">
        {live ? null : <WhatNext rest={urgentOnly ? items.length - queue.length : 0} prep={t.upNext ? { id: t.upNext.id, title: t.upNext.title } : null} />}
      </footer>
    </main>
  );
}
