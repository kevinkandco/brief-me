import Link from "next/link";
import { Nav } from "../nav";
import { Player } from "../player";
import { Listen } from "../listen";
import { Ask } from "../ask";
import { NextSteps } from "../next";
import { fmtTime } from "@/lib/away";
import { renderMarkdown } from "@/lib/md";
import { clock, loadToday, partOfDay, plural } from "@/lib/today";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { morning: "Morning brief", back_from_away: "Welcome-back brief", evening: "Evening brief" };

/** The brief: listen or read, ask about it, then triage or go back to focus, offline or calm. */
export default async function BriefPage() {
  const t = await loadToday();
  const { profile, brief, beat, items, newer, filtered, sent, closedMine, closedAuto, name } = t;
  const n = items.length;

  if (!brief) {
    return (
      <main className="shell">
        <Nav on="today" profile={profile} />
        <div className="calmhome"><h1>No brief yet</h1><p className="sub">Your first one is written at the next check, {fmtTime(beat.next)}.</p><Link className="reopen" href="/"><b>Back</b></Link></div>
      </main>
    );
  }
  const made = clock(brief.created_at);
  const label = KIND[brief.kind] ?? "Latest brief";

  return (
    <main className="shell brief-page">
      <Nav on="today" profile={profile} />
      <header className="b-hero">
        <div className="b-eyebrow">{label} <span className="live sm" /></div>
        <h1>Good {partOfDay()}, {name}</h1>
        <p className="sub">{n ? `${plural(n, "thing needs", "things need")} your attention.` : "Nothing needs you right now."}</p>
        <p className="b-meta">Made {made} · {newer.length ? `${newer.length} new since` : "up to date"} · next check {fmtTime(beat.next)}</p>
        {brief.has_audio || process.env.ELEVENLABS_API_KEY ? (
          <Player madeAt={made} src={brief.has_audio ? `/audio/${brief.id}` : null} n={newer.length} />
        ) : brief.spoken_text ? (
          <div style={{ marginTop: 12 }}><Listen text={brief.spoken_text} label="Listen to your brief" /></div>
        ) : null}
      </header>

      <article className="brief-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(brief.body_md.replace(/\n#{2,3} Handled[\s\S]*$/i, "\n")) }} />

      {sent.length || closedMine.length || closedAuto.length || filtered.length ? (
        <section className="b-sec">
          <div className="b-label">Since yesterday</div>
          {sent.length ? (
            <details>
              <summary><span>You sent from Brief Me</span><span className="n">{sent.length}</span></summary>
              <ul>{sent.map((s, i) => <li key={i}>{s.summary.replace(/^Sent your reply to /, "Reply to ").replace(/^Posted your /, "").replace(/\s*<[^>]+>/, "")}</li>)}</ul>
            </details>
          ) : null}
          {closedMine.length ? (
            <details>
              <summary><span>You closed</span><span className="n">{closedMine.length}</span></summary>
              <ul>{closedMine.map((c) => (
                <li key={c.id}>{c.source_url ? <a href={c.source_url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}
                  <small>{c.closed_reason?.replace(" (you said, in the app)", "")}</small></li>
              ))}</ul>
            </details>
          ) : null}
          {closedAuto.length ? (
            <details>
              <summary><span>Wrapped up without you</span><span className="n">{closedAuto.length}</span></summary>
              <p className="hint">I saw these resolve on their own and took them off your list. The reason is what I saw.</p>
              <ul>{closedAuto.map((c) => (
                <li key={c.id}>{c.source_url ? <a href={c.source_url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}
                  <small>{c.source === "claude" && c.did ? `Claude finished: ${c.did}` : c.closed_reason}</small></li>
              ))}</ul>
            </details>
          ) : null}
          {filtered.length ? (
            <details>
              <summary><span>Kept out of your brief</span><span className="n">{filtered.length}</span></summary>
              <p className="hint">Low-signal mail I didn&apos;t bring to you. Nothing was archived, labeled or deleted. It&apos;s all still in your inbox.</p>
              <ul>{filtered.map((h, i) => <li key={i}>{h.summary.replace(/\.$/, "")}<small>{clock(h.created_at)}</small></li>)}</ul>
            </details>
          ) : null}
        </section>
      ) : null}

      <footer className="b-end">
        <p className="b-meta">End of briefing · next check {fmtTime(beat.next)}</p>
        <NextSteps
          briefId={brief.id}
          lead={n ? <Link className="btn primary" href="/triage?one">Triage {plural(n, "thing")} →</Link> : null}
        />
      </footer>

      <Ask floating placeholder="Ask about this brief…" chip={label} suggestions={["What changed since the last brief?", "What needs me most right now?", "What can wait until tomorrow?"]} />
    </main>
  );
}
