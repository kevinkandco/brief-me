import { Nav } from "../nav";
import { Rows, Calls } from "../rows";
import { NextSteps } from "../next";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { InterruptCard, type InterruptEv } from "../interrupt";
import { BlindGrade } from "../blind";
import { fmtTime } from "@/lib/away";
import { sql, USER_ID } from "@/lib/db";
import { ago, loadToday, plural } from "@/lib/today";

export const dynamic = "force-dynamic";

/** Triage: decide each thing once, then go back to focus, offline or calm. */
export default async function Triage({ searchParams }: { searchParams: Promise<{ item?: string; one?: string }> }) {
  const { item, one } = await searchParams;
  const { profile, items, rowCalls, waitingRows, away, blind } = await loadToday();
  // Landed from a phone alert: show why it broke through, and ask whether it was worth it.
  const [ev] = item ? await sql()<{ id: string; type: string; summary: string; reason: string | null; created_at: Date; grade: "right" | "wrong" | null }[]>`
    select id, type, summary, reason, created_at, grade from events
    where user_id = ${USER_ID} and loop_id = ${item} and type in ('notified','would_interrupt')
    order by created_at desc limit 1` : [];
  const intr: InterruptEv | null = ev ? { id: ev.id, type: ev.type, summary: ev.summary, reason: ev.reason, when: ago(ev.created_at), grade: ev.grade } : null;
  const live = away?.live ? away.session : null;
  const canSend = !!(await gmailConnected().catch(() => null));
  return (
    <main className="shell">
      <Nav on="today" profile={profile} />
      {intr ? <InterruptCard ev={intr} mode={live?.mode ?? null} untilLabel={live?.planned_until ? fmtTime(live.planned_until) : null} /> : null}
      <div className="b-eyebrow">Triage</div>
      <h1 className="h-page">{items.length ? `${plural(items.length, "thing needs", "things need")} you` : "Nothing needs you"}</h1>
      <p className="sub">Reply, mark done, push to later, or tell me it wasn&apos;t for you. Every choice teaches me.</p>

      <div style={{ marginTop: 18 }}>
        <Rows items={items} focus={item} triage={one !== undefined && items.length > 1} canWrite={canWriteNow()} canSend={canSend} />
        <Calls calls={rowCalls} />
      </div>

      <BlindGrade first={blind} total={blind?.left ?? 0} />

      {waitingRows.length ? (
        <section className="b-sec">
          <div className="b-label">You&apos;re waiting on <span className="n">{waitingRows.length}</span></div>
          <ul className="waitlist">
            {waitingRows.map((w) => (
              <li key={w.id}>
                <span className="who">{w.who}</span>
                <span className="what">{w.url ? <a href={w.url} target="_blank" rel="noreferrer">{w.what}</a> : w.what}</span>
                <span className="age">{w.age}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="b-end">
        <p className="b-meta">Done for now?</p>
        <NextSteps calmLink />
      </footer>
    </main>
  );
}
