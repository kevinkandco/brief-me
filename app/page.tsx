import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Nav } from "./nav";
import { setMode } from "./actions";
import { Alerts } from "./alerts";
import { Ask } from "./ask";
import { Guard } from "./guard";
import { Rows } from "./rows";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { focusRank } from "@/lib/focus";
import { AwayLine, receiptLead } from "./receipt";
import { vapidPublicKey } from "@/lib/notify";
import { fmtTime } from "@/lib/away";
import { callAfter, focusPicks, todayRest, getWorking, smallThings, suggestSmallOn } from "@/lib/modes";
import { runningDispatches } from "@/lib/firewall";
import { clock, loadToday, partOfDay, plural } from "@/lib/today";
import { sql, USER_ID } from "@/lib/db";

export const dynamic = "force-dynamic";

// Only what the peek needs, as plain strings for the client.
const row = (r: { id: string; title: string; source: string | null; why: string | null; at: Date }) => ({ id: r.id, title: r.title, source: r.source, why: r.why, at: new Date(r.at).toISOString() });

const KIND: Record<string, string> = { morning: "Morning brief", back_from_away: "Welcome-back brief", evening: "Evening brief" };

/** Calm: the resting state. One next step, a quiet ask bar, and the latest brief one tap away. */
export default async function Calm({ searchParams }: { searchParams: Promise<{ item?: string; triage?: string; peek?: string; back?: string }> }) {
  const sp = await searchParams;
  // Old links (interrupt alerts, "triage" in Claude) land on the triage screen.
  if (sp.item || sp.triage !== undefined) redirect(`/triage${sp.item ? `?item=${sp.item}` : "?one"}`);

  const t = await loadToday();
  const { profile, brief, beat, away, items, name, upNext, newer, timebox, score, agentDone } = t;
  const jar = await cookies();
  const seen = jar.get("bm_seen")?.value;
  const seenAt = Number(jar.get("bm_seen_at")?.value ?? 0);
  const fresh = !!brief && seen !== brief.id && Date.now() - new Date(brief.created_at).getTime() < 12 * 3600_000;
  const vapidKey = await vapidPublicKey();
  const n = items.length;
  const briefName = brief ? KIND[brief.kind] ?? "Latest brief" : "";

  if (away?.live) {
    const until = away.session.planned_until;
    const untilLabel = until ? (away.session.mode === "vacation"
      ? new Date(until).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Los_Angeles" })
      : new Date(until).getTime() - Date.now() > 20 * 3600_000
        ? `${new Date(until).toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Los_Angeles" })} ${fmtTime(until)}`
        : fmtTime(until)) : null;
    const m = away.session.mode;
    const left = until ? Math.round((new Date(until).getTime() - Date.now()) / 60000) : null;
    const { musicNow } = await import("@/lib/spotify");
    const [working, picksAll, small, smallOn, running, call, music] = await Promise.all([
      getWorking(), m === "focus" ? focusPicks(left) : Promise.resolve([]),
      m === "away" || m === "offline" ? smallThings() : Promise.resolve([]), suggestSmallOn(), runningDispatches(),
      m === "focus" && until ? callAfter(new Date(until)) : Promise.resolve(null),
      musicNow(m),
    ]);
    const { lastDone } = await import("@/lib/taskdone");
    const checked = m === "focus" ? await lastDone(new Date(away.session.started_at).toISOString()).catch(() => null) : null;
    const done = new Set(working?.done ?? []);
    const picks = picksAll.filter((p) => !done.has(p.key) && !done.has(p.title));
    const restAll = m === "focus" ? await todayRest(picksAll) : { rest: [], more: 0, source: null };
    const rest = { ...restAll, rest: restAll.rest.filter((p) => !done.has(p.key) && !done.has(p.title)) };
    const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Los_Angeles" }));
    return (
      <Guard mode={away.session.mode} startedAt={new Date(away.session.started_at).toISOString()} until={until ? new Date(until).toISOString() : null}
        untilLabel={untilLabel} watched={away.watched} interrupts={away.interrupts} held={away.held}
        picks={picks} working={working?.title || working?.none ? working : null} small={smallOn ? small : []} evening={hour >= 17 || hour < 6}
        claudeOn={running.length} music={music} rest={rest} owns={working?.owns ?? []} checked={checked} prep={call ? Math.round((call.start.getTime() - new Date(until!).getTime()) / 60000) : null}
        peek={{
          since: new Date(away.session.started_at).toISOString(),
          needs: away.needs.map(row), other: [...away.fyis, ...away.updated.filter((u) => u.status === "open" && u.kind !== "they_owe")].map(row),
          keptN: away.keptN, watched: away.watched, interrupts: away.interrupts,
        }} />
    );
  }

  // Just back from offline: lead with what happened while away, not with an older brief. Once Kevin has
  // opened the brief or triaged anything since coming back, he's caught up on it and home goes back to calm.
  const returned = !!away && !away.live;
  const endedAt = returned ? new Date(away.end).getTime() : 0;
  const handled = returned && (seenAt > endedAt || await sql()<{ n: number }[]>`
    select count(*)::int as n from actions where user_id = ${USER_ID} and via <> 'auto' and created_at > ${new Date(endedAt)}`
    .then(([r]) => r.n > 0).catch(() => false));
  const back = returned && !handled;
  // Coming back from a focus or away block (scheduled or not) opens straight into the latest brief.
  // Opening it marks it read, so the next visit to home is calm again.
  if (back && brief) redirect("/brief?back");
  const newNeeds = back ? away.needs.length : 0;
  // The one recommendation: listen to a brief you haven't heard, else triage, else protect the time.
  // Right after a return, only push the brief if it actually changed while away.
  const rec = fresh && (!back || newer.length > 0)
    ? { href: "/brief", icon: "▶", label: `Listen to your ${briefName.toLowerCase()}`, detail: `${clock(brief!.created_at)} · ${n ? plural(n, "thing needs", "things need") + " you" : "nothing urgent"}` }
    : n
      ? { href: "/triage?one", icon: "☰", label: n === 1 ? "Take care of it" : `Go through all ${n}, one by one`, detail: back && !newNeeds ? `All from before you left · about ${Math.max(2, Math.round(n * 0.7))} min` : `About ${Math.max(2, Math.round(n * 0.7))} min` }
      : null;

  // What needs you, right here: the most pressing few, handled in place. No separate list page.
  const rank = (i: (typeof items)[number]) => (focusRank(i.context) ?? 9) * 10 + (i.urgency === "now" ? 0 : i.urgency === "today" ? 1 : 2);
  const needs = [...items].sort((a, b) => rank(a) - rank(b)).slice(0, 5);
  const canSend = n ? !!(await gmailConnected().catch(() => null)) : false;

  return (
    <main className="shell">
      <Nav on="today" profile={profile} score={score} />
      <div className="calmhome">
        <span className="live" />
        <h1>Good {partOfDay()}, {name}</h1>
        <p className="sub">{back ? `Welcome back. ${receiptLead(away, n - newNeeds)}` : timebox ? `You're in your ${timebox.title} block until ${fmtTime(timebox.end)}.` : fresh ? "Your brief is ready." : n ? `${plural(n, "thing needs", "things need")} you. Everything else is handled.` : "You're caught up. I'll hold anything that can wait."}</p>
        {back ? <AwayLine r={away} briefAt={brief?.created_at ?? null} newSinceBrief={newer.length} agentDone={agentDone} /> : timebox ? (
          <p className="meta">Holding {n ? plural(n, "thing") : "everything"} for your next brief{items.some((i) => i.urgency === "now") ? "" : ", none urgent"} · Only something critical breaks through · From {timebox.source[0].toUpperCase() + timebox.source.slice(1)}</p>
        ) : null}

        {/* The one next step: the only filled button on the page. */}
        {rec ? (
          <Link className="rec primary" href={rec.href}>
            <span className="ic">{rec.icon}</span>
            <span className="txt"><span className="t">{rec.label}</span><span className="s">{rec.detail}</span></span>
            <span className="arr">→</span>
          </Link>
        ) : (
          <form action={setMode} className="rec-form">
            <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value="60" />
            <button type="submit" className="rec primary">
              <span className="ic">◎</span>
              <span className="txt"><span className="t">Focus until {fmtTime(new Date(Date.now() + 3600_000))}</span><span className="s">Clear window ahead. I&apos;ll hold everything that can wait.</span></span>
              <span className="arr">→</span>
            </button>
          </form>
        )}

        {needs.length ? (
          <section className="home-needs" aria-label="Needs you">
            <div className="b-label">Needs you <span className="n">{n}</span>{n > needs.length ? <Link className="hint-r" href="/brief#ch-needs">All {n} in your brief ›</Link> : null}</div>
            <Rows items={needs} brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} />
          </section>
        ) : null}

        <Ask placeholder="Ask, or tell me something to remember…" suggestions={["What should I focus on?", "Catch me up now", "What changed since this morning?"]} />

        {/* Everything else is one tap away, in a faint footer. */}
        <div className="calmfoot">
          {upNext ? (
            <Link href="/brief">Up next: {upNext.context?.meeting?.title ?? upNext.title} · {clock(upNext.context!.meeting!.start!)}{upNext.context?.meeting?.prep ? ` · Prep: ${upNext.context.meeting.prep}` : ""}</Link>
          ) : null}
          {brief ? (
            <Link className="reopen" href="/brief">
              <span>{briefName} · {clock(brief.created_at)}</span><b>{fresh ? "Open" : "Reopen"}</b>
            </Link>
          ) : null}
          <span>Watching your email live · Full sweep at {fmtTime(beat.next)}</span>
        </div>
      </div>
      {vapidKey ? <div style={{ marginTop: 16 }}><Alerts compact vapidKey={vapidKey} /></div> : null}
    </main>
  );
}
