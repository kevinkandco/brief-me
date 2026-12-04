import { Nav } from "./nav";
import { makeAudio } from "./actions";
import { Listen } from "./listen";
import { Deck, type DeckCall, type DeckItem } from "./deck";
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
  return `${day} · ${h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening"}`;
};

export default async function Today({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const { item: focus } = await searchParams;
  const db = sql();
  const profile = await getProfile();
  const [brief] = await db<Brief[]>`
    select id, kind, headline, body_md, spoken_text, (audio_mp3 is not null or audio_url is not null) as has_audio, stats, created_at
    from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;
  const [queue, waiting, calls] = await Promise.all([getQueue(20), getWaiting(8), ungradedCalls(5)]);
  const handled = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'handled'
    and created_at > now() - interval '36 hours' order by created_at desc limit 8`;

  const items: DeckItem[] = queue.map((l) => ({
    id: l.id, title: l.title, kind: l.kind, urgency: l.urgency, counterparty: l.counterparty, source: l.source,
    source_url: l.source_url, why: l.why, summary: l.summary, draft_text: l.draft_text,
    due: l.due_at ? new Date(l.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ }) : null,
    age: ago(l.first_seen_at),
  }));
  const deckCalls: DeckCall[] = calls.filter((c) => c.type !== "draft").map((c) => ({ id: c.id, type: c.type, summary: c.summary, reason: c.reason, when: ago(c.created_at) }));
  const headline = items.length
    ? `${items.length} ${items.length === 1 ? "thing needs" : "things need"} you.`
    : "Nothing needs you.";

  return (
    <main className="shell">
      <Nav on="today" profile={profile} />
      <div className="eyebrow">{greet()}</div>
      <h1>{headline}</h1>
      <p className="sub">
        {handled.length ? `I handled ${handled.length} without you. ` : ""}
        {profile.last_run_at ? `Last checked ${new Date(profile.last_run_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ })}.` : ""}
      </p>

      {brief ? (
        <div className="hero">
          {brief.has_audio ? (
            <audio controls preload="none" src={`/audio/${brief.id}`} />
          ) : brief.spoken_text && process.env.ELEVENLABS_API_KEY ? (
            <form action={makeAudio}><input type="hidden" name="id" value={brief.id} /><button className="primary" type="submit">Make the audio brief</button></form>
          ) : brief.spoken_text ? (
            <Listen text={brief.spoken_text} label="Listen · 1 min" />
          ) : null}
        </div>
      ) : null}

      <Deck items={items} calls={deckCalls} focus={focus} />

      {waiting.length ? (
        <>
          <div className="label">Waiting on others <span className="n">{waiting.length}</span></div>
          <ul className="rows">
            {waiting.map((w) => (
              <li className="row" key={w.id}>
                <span className="who">{w.counterparty ?? ""}</span>
                <div className="main"><div className="t">{w.title}</div></div>
                <span className="fine" style={{ fontFamily: "var(--mono)", fontSize: 10.5 }}>{ago(w.first_seen_at).toUpperCase()}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {handled.length ? (
        <details className="brief" style={{ marginTop: 28 }}>
          <summary><span className="eyebrow" style={{ marginRight: 10 }}>Handled</span>{handled[0].summary}{handled.length > 1 ? ` +${handled.length - 1} more` : ""}</summary>
          <ul>{handled.map((h, i) => <li key={i}>{h.summary}</li>)}</ul>
        </details>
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
