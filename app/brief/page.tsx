import Link from "next/link";
import { Nav } from "../nav";
import { Player } from "../player";
import { Listen } from "../listen";
import { Ask } from "../ask";
import { NextSteps } from "../next";
import { fmtTime } from "@/lib/away";
import { renderMarkdown } from "@/lib/md";
import { sql, USER_ID } from "@/lib/db";
import { TZ, ago, clock, loadToday, partOfDay, plural, closedByKevin } from "@/lib/today";

export const dynamic = "force-dynamic";

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", calendar: "Calendar", claude: "Claude", github: "GitHub", linear: "Linear", asana: "Asana" };
const day = (d: Date | string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
const isToday = (d: Date | string) => day(d) === day(new Date());
const tabLabel = (d: Date | string) => isToday(d) ? clock(d) : `${new Date(d).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })} ${clock(d)}`;

type Change = "new" | "updated" | "carried";
const changeOf = (first: string | undefined, last: string | undefined, since: Date | null): Change => {
  if (!since || !first) return "carried";
  if (new Date(first) > since) return "new";
  if (last && new Date(last).getTime() - since.getTime() > 60_000) return "updated";
  return "carried";
};
const BADGE: Record<Change, string> = { new: "New", updated: "Updated", carried: "" };

/**
 * One living brief. "Now" is always built from the current items, with each item marked new, updated or
 * carried over since the last saved version. Saved versions sit in tabs, read-only.
 */
export default async function BriefPage({ searchParams }: { searchParams: Promise<{ v?: string; back?: string }> }) {
  const { v, back } = await searchParams;
  const t = await loadToday();
  const { profile, brief, beat, items, waitingRows, newer, filtered, sent, closedAll, versions, name } = t;

  const tabs = (
    <nav className="b-tabs" aria-label="Brief versions">
      <Link href="/brief" className={!v ? "on" : ""}><span className="live sm" style={{ marginLeft: 0, marginRight: 6 }} />Now</Link>
      {versions.slice(0, 6).map((x) => <Link key={x.id} href={`/brief?v=${x.id}`} className={v === x.id ? "on" : ""}>{tabLabel(x.created_at)}</Link>)}
    </nav>
  );

  // An archived version: exactly what it said then.
  if (v) {
    const [old] = await sql()<{ id: string; kind: string; body_md: string; created_at: Date }[]>`select id, kind, body_md, created_at from briefs where id = ${v} and user_id = ${USER_ID}`;
    return (
      <main className="shell brief-page">
        <Nav on="today" profile={profile} />
        {tabs}
        {old ? (
          <>
            <p className="b-meta" style={{ marginTop: 18 }}>Saved version · {day(old.created_at)} {clock(old.created_at)} · <Link href="/brief">See it now →</Link></p>
            <article className="brief-body archived" dangerouslySetInnerHTML={{ __html: renderMarkdown(old.body_md) }} />
          </>
        ) : <p className="sub">That version is gone.</p>}
      </main>
    );
  }

  const since = brief ? new Date(brief.created_at) : null;
  const marked = items.map((it) => ({ it, ch: changeOf(it.first, it.last, since) }));
  const nNew = marked.filter((m) => m.ch === "new").length, nUpd = marked.filter((m) => m.ch === "updated").length;
  const resolved = since ? closedAll.filter((c) => new Date(c.closed_at) > since) : [];
  const changes = [nNew && `${nNew} new`, nUpd && `${nUpd} updated`, resolved.length && `${resolved.length} resolved`].filter(Boolean) as string[];
  const made = brief ? clock(brief.created_at) : "";

  return (
    <main className="shell brief-page">
      <Nav on="today" profile={profile} />
      {versions.length ? tabs : null}
      <header className="b-hero">
        <div className="b-eyebrow">{back !== undefined ? "Welcome back · here\u2019s what changed" : "Living brief"} <span className="live sm" /></div>
        <h1>Good {partOfDay()}, {name}</h1>
        <p className="sub">{items.length ? `${plural(items.length, "thing needs", "things need")} you.` : "Nothing needs you right now."}{changes.length && since ? ` Since ${made}: ${changes.join(", ")}.` : ""}</p>
        <p className="b-meta">Kept up to date every check · last {beat.last ? fmtTime(beat.last) : "—"} · next {fmtTime(beat.next)}</p>
        {brief && (brief.has_audio || process.env.ELEVENLABS_API_KEY) ? (
          <Player madeAt={made} src={brief.has_audio ? `/audio/${brief.id}` : null} n={newer.length} />
        ) : brief?.spoken_text ? (
          <div style={{ marginTop: 12 }}><Listen text={brief.spoken_text} label="Listen to your brief" /></div>
        ) : null}
      </header>

      <section className="lb">
        <div className="b-label">Needs you <span className="n">{items.length}</span></div>
        {items.length ? (
          <ul className="lb-list">
            {marked.map(({ it, ch }) => (
              <li key={it.id} className={ch}>
                <Link href={`/triage?item=${it.id}`}>
                  <span className="t">{BADGE[ch] ? <em className={`badge ${ch}`}>{BADGE[ch]}</em> : null}{it.title}</span>
                  {it.summary || it.why ? <span className="d">{it.summary || it.why}</span> : null}
                  <span className="m">
                    {[it.counterparty?.replace(/^Claude: /, "Claude · "), SRC[it.source ?? ""], it.due ? `due ${it.due}` : null,
                      ch === "new" ? `new ${ago(new Date(it.first!))}` : ch === "updated" ? `updated ${ago(new Date(it.last!))}` : it.first ? `open since ${day(it.first)}` : null,
                      it.linked?.length ? `+${it.linked.length} linked` : null].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="hint">You&apos;re clear.</p>}
      </section>

      {waitingRows.length ? (
        <section className="lb">
          <div className="b-label">Waiting on others <span className="n">{waitingRows.length}</span></div>
          <ul className="lb-list">
            {waitingRows.map((w) => {
              const ch = changeOf(w.first, w.last, since);
              return (
                <li key={w.id} className={ch}>
                  <a href={w.url ?? "#"} target="_blank" rel="noreferrer">
                    <span className="t">{BADGE[ch] ? <em className={`badge ${ch}`}>{BADGE[ch]}</em> : null}{w.what}</span>
                    <span className="m">{w.who} · waiting {w.age.replace(" ago", "")}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {resolved.length ? (
        <section className="lb">
          <div className="b-label">Resolved since {made} <span className="n">{resolved.length}</span></div>
          <ul className="lb-list done">
            {resolved.map((c) => (
              <li key={c.id}>
                <a href={c.source_url ?? "#"} target="_blank" rel="noreferrer">
                  <span className="t"><s>{c.title}</s></span>
                  <span className="m">{closedByKevin(c.closed_reason) ? `You closed it · ${c.closed_reason}` : c.source === "claude" && c.did ? `Claude finished: ${c.did}` : `Wrapped up without you · ${c.closed_reason ?? ""}`}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {sent.length || filtered.length ? (
        <section className="b-sec">
          {sent.length ? (
            <details>
              <summary><span>You sent from Brief Me</span><span className="n">{sent.length}</span></summary>
              <ul>{sent.map((s, i) => <li key={i}>{s.summary.replace(/^Sent your reply to /, "Reply to ").replace(/^Posted your /, "").replace(/\s*<[^>]+>/, "")}<small>{clock(s.created_at)}</small></li>)}</ul>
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
        <p className="b-meta">That&apos;s everything · next check {fmtTime(beat.next)}</p>
        <NextSteps
          briefId={brief?.id}
          calmLink={!brief}
          lead={items.length ? <Link className="btn primary" href="/triage?one">Triage {plural(items.length, "thing")} →</Link> : null}
        />
      </footer>

      <Ask floating placeholder="Ask about this brief…" chip="Living brief" suggestions={["What changed since this morning?", "What needs me most right now?", "What can wait until tomorrow?"]} />
    </main>
  );
}
