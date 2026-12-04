import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Nav } from "./nav";
import { setMode } from "./actions";
import { Alerts } from "./alerts";
import { Ask } from "./ask";
import { Guard } from "./guard";
import { vapidPublicKey } from "@/lib/notify";
import { fmtTime } from "@/lib/away";
import { clock, loadToday, partOfDay, plural } from "@/lib/today";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { morning: "Morning brief", back_from_away: "Welcome-back brief", evening: "Evening brief" };

/** Calm: the resting state. One next step, a quiet ask bar, and the latest brief one tap away. */
export default async function Calm({ searchParams }: { searchParams: Promise<{ item?: string; triage?: string; peek?: string; back?: string }> }) {
  const sp = await searchParams;
  // Old links (interrupt alerts, "triage" in Claude) land on the triage screen.
  if (sp.item || sp.triage !== undefined) redirect(`/triage${sp.item ? `?item=${sp.item}` : "?one"}`);

  const t = await loadToday();
  const { profile, brief, beat, away, items, name, upNext } = t;
  const seen = (await cookies()).get("bm_seen")?.value;
  const fresh = !!brief && seen !== brief.id && Date.now() - new Date(brief.created_at).getTime() < 12 * 3600_000;
  const vapidKey = await vapidPublicKey();
  const n = items.length;
  const briefName = brief ? KIND[brief.kind] ?? "Latest brief" : "";

  if (away?.live) {
    const until = away.session.planned_until;
    const untilLabel = until ? (away.session.mode === "vacation"
      ? new Date(until).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Los_Angeles" })
      : fmtTime(until)) : null;
    return (
      <Guard mode={away.session.mode} startedAt={new Date(away.session.started_at).toISOString()} until={until ? new Date(until).toISOString() : null}
        untilLabel={untilLabel} watched={away.watched} interrupts={away.interrupts} held={away.held} />
    );
  }

  // The one recommendation: listen to a brief you haven't heard, else triage, else protect the time.
  const rec = fresh
    ? { href: "/brief", icon: "▶", label: `Listen to your ${briefName.toLowerCase()}`, detail: `${clock(brief!.created_at)} · ${n ? plural(n, "thing needs", "things need") + " you" : "nothing urgent"}` }
    : n
      ? { href: "/triage", icon: "☰", label: `Go through ${plural(n, "thing")} that need you`, detail: `About ${Math.max(2, Math.round(n * 0.7))} min · one at a time or as a list` }
      : null;

  return (
    <main className="shell">
      <Nav on="today" profile={profile} />
      <div className="calmhome">
        <span className="live" />
        <h1>Good {partOfDay()}, {name}</h1>
        <p className="sub">{sp.back !== undefined ? "Welcome back. Nothing changed while you were away." : fresh ? "Your brief is ready." : n ? `${plural(n, "thing needs", "things need")} you. Everything else is handled.` : "You're caught up for now."}</p>
        <p className="meta">Next check at {fmtTime(beat.next)} · Watching for anything urgent</p>

        {rec ? (
          <Link className="rec" href={rec.href}>
            <span className="ic">{rec.icon}</span>
            <span className="txt"><span className="t">{rec.label}</span><span className="s">{rec.detail}</span></span>
            <span className="arr">→</span>
          </Link>
        ) : (
          <form action={setMode} className="rec-form">
            <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value="60" />
            <button type="submit" className="rec">
              <span className="ic">◎</span>
              <span className="txt"><span className="t">Focus until {fmtTime(new Date(Date.now() + 3600_000))}</span><span className="s">Clear window ahead. I&apos;ll hold everything that can wait.</span></span>
              <span className="arr">→</span>
            </button>
          </form>
        )}

        {upNext ? (
          <Link className="upnext" href="/brief">
            <span className="k">Up next</span>
            <span className="t">{upNext.context?.meeting?.title ?? upNext.title} · {clock(upNext.context!.meeting!.start!)}</span>
            {upNext.context?.meeting?.prep ? <span className="s">Prep: {upNext.context.meeting.prep}</span> : null}
          </Link>
        ) : null}

        <Ask suggestions={["What should I focus on?", "Catch me up now", "What changed since this morning?"]} />

        {brief ? (
          <Link className="reopen" href="/brief">
            <span>{briefName} · {clock(brief.created_at)}</span><b>{fresh ? "Open" : "Reopen"}</b>
          </Link>
        ) : null}
        {away && !away.live ? (
          <p className="meta" style={{ marginTop: 18 }}>Back from offline · {away.watched} watched · {plural(away.interrupts, "interruption")}</p>
        ) : null}
      </div>
      {vapidKey ? <div style={{ marginTop: 40 }}><Alerts compact vapidKey={vapidKey} /></div> : null}
    </main>
  );
}
