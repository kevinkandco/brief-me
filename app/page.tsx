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
      ) : (
        <>
          <h1>{headline}</h1>
          <p className="sub">{handled.length ? `I handled ${handled.length} without you.` : "I'm keeping watch."}</p>
        </>
      )}
      <Freshness last={beat.last ? beat.last.toISOString() : null} next={beat.next.toISOString()} late={beat.late} />
      {brief && !away?.live ? (
        brief.has_audio || process.env.ELEVENLABS_API_KEY ? (
          <Player
            madeAt={new Date(brief.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })}
            src={brief.has_audio ? `/audio/${brief.id}` : null}
            n={fresh.n}
          />
        ) : brief.spoken_text ? (
          <div style={{ marginTop: 14 }}><Listen text={brief.spoken_text} label="Listen to your brief" /></div>
        ) : null
      ) : null}
      {vapidKey ? <Alerts compact vapidKey={vapidKey} /> : null}

      {away && !away.live ? (
        <>
          <div className="label">While you were away · {fmtTime(away.session.started_at)} to {fmtTime(away.end)}</div>
          <div className="receipt" style={{ marginTop: 0 }}>
            <div className="r"><b>{away.watched}</b>things watched</div>
            <div className="r"><b className="g">{away.interrupts}</b>{away.interrupts === 1 ? "interruption" : "interruptions"}{away.notified[0] ? `: ${away.notified[0].summary}` : ""}</div>
            <div className="r"><b>{away.held}</b>held for you, below</div>
            <div className="r"><b>{away.handled}</b>filed quietly</div>
          </div>
          {trust ? <p className="meta-line" style={{ marginTop: 10 }}>{trust.hours}h offline this month · {trust.accuracy == null ? "no graded interrupts yet" : `${Math.round(trust.accuracy * 100)}% interrupts right`} · {trust.missed} {trust.missed === 1 ? "miss" : "misses"} reported</p> : null}
        </>
      ) : null}

      {away?.live && !peek ? null : (
        <>
          {peek ? <p className="peekbar">Peeking. You&apos;re still offline, and nothing here will buzz you.</p> : null}
          <div className="label">Needs you <span className="n">{items.length}</span></div>
          <Rows items={items} focus={focus} triage={triage !== undefined} canWrite={canWriteNow()} canSend={!!(await gmailConnected().catch(() => null))} />
          <Calls calls={rowCalls} />

        </>
      )}

      {waiting.length + agentMoving.length ? (
        <>
          <div className="label">Waiting on others <span className="n">{waiting.length + agentMoving.length}</span></div>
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

      {handled.length || finished.length ? (
        <>
          <div className="label">Handled for you</div>
          <p className="sub" style={{ color: "var(--sub)", lineHeight: "23px" }}>{[
            ...finished.map((f) => `${(f.counterparty ?? "Claude").replace(/^Claude: /, "Claude finished ")}${f.did ? `: ${f.did}` : ""}`),
            ...handled.map((h) => h.summary),
          ].map((x) => x.replace(/\.$/, "")).join(". ")}.</p>
        </>
      ) : null}

      {brief ? (
        <details className="brief" style={{ marginTop: 10 }}>
          <summary><span className="eyebrow" style={{ marginRight: 10 }}>Full brief</span>{new Date(brief.created_at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: TZ })}</summary>
          <div dangerouslySetInnerHTML={{ __html: renderMarkdown(brief.body_md) }} />
        </details>
      ) : null}

      <p className="fine" style={{ marginTop: 36 }}>
        You can also say &ldquo;triage&rdquo; to Claude. Every choice, here or there, teaches Brief Me what matters.
      </p>
    </main>
  );
}
