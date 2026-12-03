import { Nav } from "./nav";
import { closeLoop, makeAudio } from "./actions";
import { getProfile, RANK, sql, USER_ID, type Brief, type Loop } from "@/lib/db";
import { renderMarkdown } from "@/lib/md";

export const dynamic = "force-dynamic";

const KIND: Record<Loop["kind"], string> = { you_owe: "You owe", they_owe: "Waiting on", prep: "Prep", fyi: "FYI" };
const fmt = (d: Date) =>
  new Date(d).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

export default async function Today() {
  const db = sql();
  const profile = await getProfile();
  const [brief] = await db<Brief[]>`
    select id, kind, headline, body_md, spoken_text, (audio_mp3 is not null or audio_url is not null) as has_audio, stats, created_at
    from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;
  const loops = await db<Loop[]>`select * from loops where user_id = ${USER_ID} and status in ('open','waiting') limit 200`;
  const onYou = loops.filter((l) => l.status === "open" && l.kind !== "they_owe" && l.kind !== "fyi").sort((a, b) => RANK[a.urgency] - RANK[b.urgency]);
  const waiting = loops.filter((l) => l.status === "waiting" || l.kind === "they_owe");
  const handled = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type in ('handled','draft')
    and created_at > now() - interval '24 hours' order by created_at desc limit 12`;

  return (
    <main className="shell">
      <Nav on="today" profile={profile} />
      {brief ? (
        <>
          <h1>{brief.headline ?? "Your brief"}</h1>
          <p className="sub">{fmt(brief.created_at)}{profile.last_run_at ? ` · last checked ${fmt(profile.last_run_at)}` : ""}</p>
          {brief.has_audio ? (
            <audio controls preload="none" src={`/audio/${brief.id}`} style={{ width: "100%" }} />
          ) : brief.spoken_text && process.env.ELEVENLABS_API_KEY ? (
            <form action={makeAudio}>
              <input type="hidden" name="id" value={brief.id} />
              <button className="primary" type="submit">▶ Make the audio brief</button>
            </form>
          ) : brief.spoken_text ? (
            <p className="fine">Audio turns on once your ElevenLabs key is added in Vercel.</p>
          ) : null}
        </>
      ) : (
        <>
          <h1>No brief yet</h1>
          <p className="sub">Your first one appears here after Claude runs Brief Me.</p>
        </>
      )}

      <div className="label">Needs you <span className="n">{onYou.length}</span></div>
      {onYou.length ? (
        <ul className="rows">
          {onYou.slice(0, 8).map((l) => (
            <li className="row" key={l.id}>
              <form action={closeLoop}>
                <input type="hidden" name="id" value={l.id} />
                <button className="check" title="Mark done" aria-label={`Mark done: ${l.title}`} />
              </form>
              <div className="main">
                <div className="t">{l.source_url ? <a href={l.source_url} target="_blank" rel="noreferrer">{l.title}</a> : l.title}</div>
                <div className="w">{[l.counterparty, l.source, l.why].filter(Boolean).join(" · ")}</div>
              </div>
              <span className={`tag ${l.urgency}`}>{l.urgency === "now" ? "Now" : KIND[l.kind]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">Nothing needs you right now.</p>
      )}

      {waiting.length ? (
        <>
          <div className="label">Waiting on others <span className="n">{waiting.length}</span></div>
          <ul className="rows">
            {waiting.slice(0, 6).map((l) => (
              <li className="row" key={l.id}>
                <div className="main">
                  <div className="t">{l.title}</div>
                  <div className="w">{[l.counterparty, l.why].filter(Boolean).join(" · ")}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {handled.length ? (
        <>
          <div className="label">Handled for you <span className="n">{handled.length}</span></div>
          <ul className="rows">
            {handled.map((h, i) => (
              <li className="row" key={i}><div className="w">{h.summary}</div></li>
            ))}
          </ul>
        </>
      ) : null}

      {brief ? (
        <>
          <div className="label">Full brief</div>
          <div className="brief" dangerouslySetInnerHTML={{ __html: renderMarkdown(brief.body_md) }} />
        </>
      ) : null}
    </main>
  );
}
