import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { Nav } from "./nav";
import { setMode } from "./actions";
import { Player } from "./player";
import { Freshness } from "./freshness";
import { after } from "next/server";
import { synthesize } from "@/lib/audio";
import { sinceBrief } from "@/lib/compose";
import { Listen } from "./listen";
import { Alerts } from "./alerts";
import { vapidPublicKey } from "@/lib/notify";
import { Rows, Calls, type RowCall, type RowItem } from "./rows";
import { awayState, fmtTime, heartbeat, trustRecord } from "@/lib/away";
import { getProfile, sql, USER_ID, type Brief } from "@/lib/db";
import { getQueue, getWaiting, ungradedCalls } from "@/lib/triage";
import { renderMarkdown } from "@/lib/md";
import { Ask } from "./ask";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const ago = (d: Date) => {
  const h = (Date.now() - new Date(d).getTime()) / 3600_000;
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};
const greet = () => {
  const now = new Date();
  const h = Number(now.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  const day = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ }).replace(",", " ·");
  return `${h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening"} briefing · ${day}`;
};
const partOfDay = () => {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  return h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
};
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export default async function Today({ searchParams }: { searchParams: Promise<{ item?: string; triage?: string; peek?: string }> }) {
  const { item: focus, triage, peek: peekParam } = await searchParams;
  const db = sql();
  const profile = await getProfile();
  const [brief] = await db<Brief[]>`
    select id, kind, headline, body_md, spoken_text, (audio_mp3 is not null or audio_url is not null) as has_audio, stats, created_at
    from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;
  const [queue, waiting, calls, away, trust] = await Promise.all([getQueue(20), getWaiting(8), ungradedCalls(5), awayState(), trustRecord()]);
  const beat = heartbeat(profile);
  const vapidKey = await vapidPublicKey();
  const peek = !!away?.live && peekParam !== undefined;
  // Briefs written by the check-in arrive without audio: voice the newest one once, in the background.
  if (brief && !brief.has_audio && brief.spoken_text && process.env.ELEVENLABS_API_KEY) {
    const id = brief.id, text = brief.spoken_text;
    after(async () => {
      const [claimed] = await db<{ n: number }[]>`
        insert into events (user_id, type, summary) select ${USER_ID}, 'run', ${`voicing:${id}`}
        where not exists (select 1 from events where user_id = ${USER_ID} and type = 'run' and summary = ${`voicing:${id}`})
        returning 1 as n`;
      if (claimed) await synthesize(id, text).catch(() => false);
    });
  }

  const newer = brief ? await sinceBrief(brief.created_at) : [];
  const fresh = { n: newer.length };
  const handled = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'handled'
    and created_at > now() - interval '36 hours' order by created_at desc limit 8`;

  const all: RowItem[] = queue.map((l) => ({
    id: l.id, title: l.title, kind: l.kind, urgency: l.urgency, counterparty: l.counterparty, source: l.source,
    source_url: l.source_url, why: l.why, summary: l.summary, draft_text: l.draft_text,
    due: l.due_at ? new Date(l.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ }) : null,
    age: ago(l.first_seen_at),
    context: ((l as unknown as { context?: RowItem["context"] }).context) ?? null,
  }));
  // One row per topic: the most urgent item leads, the rest ride along as connected sources.
  const byTopic = new Map<string, RowItem>();
  const grouped: RowItem[] = [];
  for (const it of all) {
    const t = it.context?.topic?.trim().toLowerCase();
    const lead = t ? byTopic.get(t) : undefined;
    if (lead) {
      (lead.linked ??= []).push({ id: it.id, title: it.title, source: it.source, source_url: it.source_url, counterparty: it.counterparty });
      continue;
    }
    if (t) byTopic.set(t, it);
    grouped.push(it);
  }
  // AI work is treated like a coworker: its asks sit in Needs you next to people's, its in-flight work
  // shows like a colleague's, and the coworker section sums up what it finished, is doing, and needs.
  const isAgent = (i: { source: string | null }) => i.source === "claude";
  const items = grouped.filter((i) => !(isAgent(i) && i.kind === "fyi"));
  const agentMoving = grouped.filter((i) => isAgent(i) && i.kind === "fyi");
  const finished = await db<{ title: string; counterparty: string | null; did: string | null }[]>`
    select title, counterparty, context->>'did' as did from loops where user_id = ${USER_ID} and source = 'claude' and status = 'closed' and closed_at > now() - interval '36 hours'
    order by closed_at desc limit 4`;
  const closedRecent = await db<{ id: string; title: string; closed_reason: string | null; source_url: string | null; counterparty: string | null }[]>`
    select id, title, closed_reason, source_url, counterparty from loops where user_id = ${USER_ID} and status = 'closed'
    and coalesce(source, '') <> 'claude' and closed_at > now() - interval '36 hours' order by closed_at desc limit 12`;
  const rowCalls: RowCall[] = calls.filter((c) => c.type !== "draft").map((c) => ({ id: c.id, type: c.type, summary: c.summary, reason: c.reason, when: ago(c.created_at) }));
  const needN = items.length;
  const headline = needN
    ? `${needN} ${needN === 1 ? "thing needs" : "things need"} you.`
    : "Nothing needs you.";

  return (
    <main className="shell">
      <Nav on="today" profile={profile} />
      <div className="eyebrow">{greet()}</div>
      {away?.live ? (
        <div className="calm">
          <span className="pulse" />
          <div className="eyebrow" style={{ color: "var(--green)" }}>Watching</div>
          <h1 style={{ margin: 0 }}>You&apos;re offline{away.session.planned_until ? ` until ${fmtTime(away.session.planned_until)}` : ""}.</h1>
          <p className="sub">Put the phone down. I&apos;ll only reach you if something can&apos;t wait.</p>
          <p className="meta-line">{away.watched} watched · {away.interrupts} interrupted you · {away.held} held for you</p>
          <div className="calm-btns">
            {peek ? <a className="btn" href="/">Close peek</a> : <a className="btn" href="/?peek">Peek</a>}
            <form action={setMode}><input type="hidden" name="mode" value="" /><button className="primary" type="submit">I&apos;m back</button></form>
          </div>
        </div>
      ) : needN === 0 ? (
        <div className="calmhome">
          <span className="dot" />
          <h1>Good {partOfDay()}, {profile.display_name?.split(" ")[0] ?? "Kevin"}.</h1>
          <p className="sub">You&apos;re caught up for now.</p>
          <p className="watch">Next check at {fmtTime(beat.next)} · Watching for anything urgent</p>
          {waiting[0] ? (
            <a className="nextup" href={waiting[0].source_url ?? "#waiting"} target={waiting[0].source_url ? "_blank" : undefined} rel="noreferrer">
              <span className="ic">↗</span>
              <span><span className="t">{waiting[0].title}</span><span className="s">Waiting on {waiting[0].counterparty ?? "someone"} · {ago(waiting[0].first_seen_at)}</span></span>
              <span className="arr">›</span>
            </a>
          ) : null}
        </div>
      ) : (
        <div className="home-h">
          <h1>Good {partOfDay()}, {profile.display_name?.split(" ")[0] ?? "Kevin"}.</h1>
          <p className="sub">{headline.replace(/\.$/, "")}{handled.length ? `, and I handled ${handled.length} without you.` : "."}</p>
        </div>
      )}
      {!away?.live ? <Ask suggestions={needN ? ["What should I do first?", "What can wait?", "Catch me up now"] : ["What should I focus on?", "Catch me up now", "What changed since this morning?"]} /> : null}
      {needN || beat.late || away?.live ? <Freshness last={beat.last ? beat.last.toISOString() : null} next={beat.next.toISOString()} late={beat.late} /> : null}
      {brief && !away?.live ? (
        <details className="reopen-wrap">
          <summary className="reopen">{brief.kind === "evening" ? "Evening" : "Latest"} brief · {new Date(brief.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })} · <b>Reopen</b>{fresh.n ? ` · ${fresh.n} new since` : ""}</summary>
          {brief.has_audio || process.env.ELEVENLABS_API_KEY ? (
            <Player
              madeAt={new Date(brief.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })}
              src={brief.has_audio ? `/audio/${brief.id}` : null}
              n={fresh.n}
            />
          ) : brief.spoken_text ? (
            <div style={{ marginTop: 14 }}><Listen text={brief.spoken_text} label="Listen to your brief" /></div>
          ) : null}
          <div className="brief" dangerouslySetInnerHTML={{ __html: renderMarkdown(brief.body_md) }} />
        </details>
      ) : null}
      {vapidKey ? <Alerts compact vapidKey={vapidKey} /> : null}

      {away && !away.live ? (
        <p className="awayline">
          Away {fmtTime(away.session.started_at)}–{fmtTime(away.end)} · {away.watched} watched · {plural(away.interrupts, "interruption")}{away.notified[0] ? ` (${away.notified[0].summary})` : ""} · {away.handled} filed quietly
          {trust ? <><br /><span className="meta-line">{trust.hours}h offline this month · {trust.accuracy == null ? "no graded interrupts yet" : `${Math.round(trust.accuracy * 100)}% interrupts right`} · {plural(trust.missed, "miss", "misses")} reported</span></> : null}
        </p>
      ) : null}

      {away?.live && !peek ? null : (
        <>
          {peek ? <p className="peekbar">Peeking. You&apos;re still offline, and nothing here will buzz you.</p> : null}
          {items.length ? <div className="label">Needs you <span className="n">{items.length}</span></div> : null}
          <Rows items={items} focus={focus} triage={triage !== undefined} canWrite={canWriteNow()} canSend={!!(await gmailConnected().catch(() => null))} />
          <Calls calls={rowCalls} />

        </>
      )}

      {waiting.length + agentMoving.length ? (
        <>
          <div className="label" id="waiting">Waiting on others <span className="n">{waiting.length + agentMoving.length}</span></div>
          <ul className="rows">
            {[...waiting.map((w) => ({ id: w.id, who: w.counterparty, title: w.title, age: ago(w.first_seen_at), url: w.source_url })),
              ...agentMoving.map((m) => ({ id: m.id, who: m.counterparty, title: m.context?.next || m.title, age: m.age, url: m.source_url }))].map((w) => (
              <li className="row" key={w.id}>
                <span className="who">{(w.who ?? "").replace(/^Claude: /, "Claude · ")}</span>
                <div className="main"><div className="t">{w.url ? <a href={w.url} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>{w.title}</a> : w.title}</div></div>
                <span className="fine" style={{ fontFamily: "var(--mono)", fontSize: 10.5 }}>{w.age.toUpperCase()}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {handled.length || finished.length || closedRecent.length ? (
        <section className="handled">
          <div className="label">Handled for you</div>
          <p className="lead">{(() => {
            const parts = [
              closedRecent.length ? `closed ${plural(closedRecent.length, "thread")} that wrapped up on their own` : "",
              handled.length ? `kept ${plural(handled.length, "message")} out of your way` : "",
              finished.length ? `Claude finished ${plural(finished.length, "task")}` : "",
            ].filter(Boolean);
            const txt = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
            return `In the last day and a half I ${txt}.`;
          })()}</p>
          {closedRecent.length ? (
            <details>
              <summary><span className="n">{closedRecent.length}</span> Closed <span className="chev">›</span></summary>
              <ul>{closedRecent.map((c) => (
                <li key={c.id}>{c.source_url ? <a href={c.source_url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}
                  {c.closed_reason || c.counterparty ? <small>{[c.counterparty, c.closed_reason].filter(Boolean).join(" · ")}</small> : null}</li>
              ))}</ul>
            </details>
          ) : null}
          {handled.length ? (
            <details>
              <summary><span className="n">{handled.length}</span> Kept out of your way <span className="chev">›</span></summary>
              <ul>{handled.map((h, i) => <li key={i}>{h.summary.replace(/\.$/, "")}</li>)}</ul>
            </details>
          ) : null}
          {finished.length ? (
            <details>
              <summary><span className="n">{finished.length}</span> Claude finished <span className="chev">›</span></summary>
              <ul>{finished.map((f, i) => <li key={i}>{f.title}{f.did ? <small>{f.did}</small> : null}</li>)}</ul>
            </details>
          ) : null}
        </section>
      ) : null}

      <p className="fine" style={{ marginTop: 36 }}>
        You can also say &ldquo;triage&rdquo; to Claude. Every choice, here or there, teaches Brief Me what matters.
      </p>
    </main>
  );
}
