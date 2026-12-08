import Link from "next/link";
import { Nav } from "../nav";
import { Player, type Mark } from "../player";
import { momentNow, waitsForMonday } from "@/lib/week";
import { calendarWhileAway, phrase } from "@/lib/calendar";
import { Listen } from "../listen";
import { Rows } from "../rows";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { ModeDock } from "../dock";
import { TimeLine } from "./time";
import { focusRank } from "@/lib/focus";
import { AwayBlock } from "../receipt";
import { BriefStatus } from "../status";
import { Scorecard } from "../scorecard";
import { QuickChecks } from "../quickcheck";
import { BriefLog, type LogEntry } from "./log";
import { Inbox, type InboxRow } from "./inbox";
import { inboxState, KIND_LABEL, UNDO_DAYS, type Cleanup } from "@/lib/cleanup";
import { fmtTime } from "@/lib/away";
import { renderMarkdown } from "@/lib/md";
import { sql, USER_ID } from "@/lib/db";
import { TZ, ago, clock, loadToday, partOfDay, plural, closedByKevin } from "@/lib/today";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { morning: "Morning brief", evening: "Evening brief", back_from_away: "Welcome-back brief", adhoc: "Catch-up brief" };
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
export default async function BriefPage({ searchParams }: { searchParams: Promise<{ v?: string; back?: string; log?: string; checks?: string }> }) {
  const { v, back, log, checks } = await searchParams;
  const t = await loadToday();
  const { profile, brief, beat, items, waitingRows, newer, filtered, sent, closedAll, versions, agentMoving, ahead, slipping, focus, time, name, away } = t;
  const onLog = log !== undefined || !!v;

  const tabs = (
    <nav className="b-tabs" aria-label="Brief views">
      <Link href="/brief" className={!onLog ? "on" : ""}><span className="live sm" style={{ marginLeft: 0, marginRight: 7 }} />Today</Link>
      <Link href="/brief?log" className={onLog ? "on" : ""}>Briefing log</Link>
    </nav>
  );

  if (log !== undefined && !v) {
    // One entry per briefing: versions saved within two minutes of each other are the same briefing.
    const entries: LogEntry[] = [];
    let lastAt = Infinity;
    for (const x of versions) {
      const at = new Date(x.created_at).getTime();
      if (lastAt - at < 120_000) continue;
      lastAt = at;
      const secs = Math.max(20, Math.round((x.chars || 0) / 15));
      const p = (n: number) => String(n).padStart(2, "0");
      const d = new Date(new Date(x.created_at).toLocaleString("en-US", { timeZone: TZ }));
      entries.push({
        id: x.id, kind: KIND[x.kind] ?? "Brief", when: clock(x.created_at),
        date: new Date(x.created_at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ }),
        dur: `${Math.floor(secs / 60)}:${p(secs % 60)}`, items: (x.stats?.needs_you ?? 0) + (x.stats?.handled ?? 0),
        code: `${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`, headline: x.headline,
      });
    }
    return (
      <main className="shell brief-page">
        <Nav on="today" profile={profile} />
        {tabs}
        <p className="b-meta" style={{ margin: "0 0 14px" }}>Your brief stays current on its own. Earlier versions are kept here, exactly as they were.</p>
        <BriefLog entries={entries} />
      </main>
    );
  }

  // An archived version: exactly what it said then.
  if (v) {
    const [old] = await sql()<{ id: string; kind: string; body_md: string; created_at: Date }[]>`select id, kind, body_md, created_at from briefs where id = ${v} and user_id = ${USER_ID}`;
    return (
      <main className="shell brief-page">
        <Nav on="today" profile={profile} />
        {tabs}
        {old ? (
          <>
            <p className="b-meta" style={{ marginTop: 4 }}><Link href="/brief?log">← Briefing log</Link> · {KIND[old.kind] ?? "Brief"} · {day(old.created_at)} {clock(old.created_at)} · <Link href="/brief">See it now →</Link></p>
            <article className="brief-body archived" dangerouslySetInnerHTML={{ __html: renderMarkdown(old.body_md) }} />
          </>
        ) : <p className="sub">That version is gone.</p>}
      </main>
    );
  }

  const since = brief ? new Date(brief.created_at) : null;
  const canSend = !!(await gmailConnected().catch(() => null));
  const decorate = (list: typeof items) => list.map((it) => {
    const ch = changeOf(it.first, it.last, since);
    const days = it.first ? Math.max(1, Math.round((Date.now() - new Date(it.first).getTime()) / 86_400_000)) : 1;
    const c = it.context;
    const noteFresh = c?.change && (!c.change_at || !since || new Date(c.change_at) > since);
    const change = ch === "updated" ? (noteFresh ? c!.change! : (it.source === "claude" || it.source === "codex") && c?.did ? `Since last brief: ${c.did}` : `New activity ${ago(new Date(it.last!))}`) : null;
    const newLinked = since ? (it.linked ?? []).filter((l) => l.first && new Date(l.first) > since).length : 0;
    const badge = ch === "new" ? "new" as const : ch === "updated" ? "updated" as const : since && days >= 1 && it.first && new Date(it.first) < since ? "rolled" as const : undefined;
    return { ...it, ch, badge, days, change, newLinked,
      note: ch === "new" ? `new ${ago(new Date(it.first!))}` : ch === "updated" ? `updated ${ago(new Date(it.last!))}` : it.first ? `open since ${day(it.first)}` : it.age };
  });
  // Who's who: everything open with each person, for the person chips' hover cards.
  const key = (c: string | null) => (c ?? "").replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim().toLowerCase();
  const people = new Map<string, { email?: string; open: string[]; waiting: string[]; last?: string }>();
  const bump = (c: string | null, title: string, lastIso: string | undefined, waiting = false) => {
    const k = key(c); if (!k || c?.startsWith("Claude")) return;
    const p = people.get(k) ?? { open: [], waiting: [] };
    p.email ??= c?.match(/<([^>]+)>/)?.[1];
    (waiting ? p.waiting : p.open).push(title);
    if (lastIso && (!p.last || lastIso > p.last)) p.last = lastIso;
    people.set(k, p);
  };
  items.forEach((i) => bump(i.counterparty, i.title, i.last));
  waitingRows.forEach((w) => bump(w.who, w.what, w.last, true));
  const withPeople = <T extends { counterparty: string | null }>(list: T[]) => list.map((i) => ({ ...i, person: people.get(key(i.counterparty)) }));
  const marked = withPeople(decorate(items));
  const agents = decorate(agentMoving);
  const everything = [...marked, ...agents];
  const nNew = everything.filter((m) => m.ch === "new").length, nUpd = everything.filter((m) => m.ch === "updated").length;
  const resolved = since ? closedAll.filter((c) => new Date(c.closed_at) > since) : [];
  const changes = [nNew && `${nNew} new`, nUpd && `${nUpd} updated`, resolved.length && `${resolved.length} resolved`].filter(Boolean) as string[];
  const peopleWaiting = waitingRows.filter((w) => !w.who.startsWith("Claude"));
  const names = (xs: { title: string }[], n = 2) => xs.slice(0, n).map((x) => x.title.replace(/\.$/, "")).join("; ") + (xs.length > n ? `, and ${xs.length - n} more` : "");
  const newOnes = everything.filter((m) => m.ch === "new"), updOnes = everything.filter((m) => m.ch === "updated");
  const newLine = newOnes.length ? `New: ${names(newOnes)}.` : "";
  const movedLine = [
    updOnes.length ? `Moved: ${updOnes.slice(0, 2).map((u) => `${u.title.replace(/\.$/, "")} (${(u.change ?? "").replace(/\.$/, "")})`).join("; ")}${updOnes.length > 2 ? `, plus ${updOnes.length - 2} more` : ""}.` : "",
    resolved.length ? `Resolved: ${names(resolved)}.` : "",
  ].filter(Boolean).join(" ");
  const summary = [newLine, movedLine].filter(Boolean).join(" ");
  const made = brief ? clock(brief.created_at) : "";
  const inbox = await inboxState().catch(() => null);
  const ibRow = (c: Cleanup): InboxRow => ({
    id: c.id, sender: c.sender, who: c.sender_name ?? c.sender, subject: c.subject ?? "", kind: KIND_LABEL[c.kind] ?? "Bulk mail", kindKey: c.kind, reason: c.reason, url: c.source_url,
    when: isToday(c.acted_at ?? c.created_at) ? clock(c.acted_at ?? c.created_at) : tabLabel(c.acted_at ?? c.created_at), by: c.archived_by,
  });

  // Where in the week this is (lib/week.ts). Friday afternoon and the weekend split what needs you into
  // what can't wait and what can wait till Monday; Friday also recaps the week; Monday looks at the week.
  const moment = momentNow();
  const light = waitsForMonday(moment);
  const urgentNow = (i: (typeof marked)[number]) => i.urgency === "now" || i.urgency === "today";
  const firstUp = light ? marked.filter(urgentNow) : marked;
  const canWait = light ? marked.filter((i) => !urgentNow(i)) : [];
  const firstLabel = moment.key === "friday_wrap" ? "Before the weekend" : light ? "Only if it can\u2019t wait" : "Where to focus";
  // Where to focus: the check-in's picks (each with its reason), else the top three. The rest follows.
  const picked = firstUp.filter((i) => focusRank(i.context) !== null).slice(0, 3);
  const focusRows = (picked.length ? picked : firstUp.slice(0, 3)).map((i) => i.context?.focus?.why ? { ...i, summary: i.context.focus.why } : i);
  const alsoRows = firstUp.filter((i) => !focusRows.some((f) => f.id === i.id));
  const aheadLabel = moment.key === "monday_morning" || moment.key === "sunday_evening" ? "Your week ahead" : moment.key === "friday_wrap" ? "Coming up, incl. the weekend" : "Coming up";
  const KEV = "^(Done |Draft approved |Not important \\(you said)";
  const [week] = moment.key === "friday_wrap" && moment.recapFrom ? await sql()<{ mine: number; auto: number; quiet: number }[]>`
    select (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${moment.recapFrom} and closed_reason ~ ${KEV})::int as mine,
           (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${moment.recapFrom} and coalesce(closed_reason, '') !~ ${KEV})::int as auto,
           (select count(*) from events where user_id = ${USER_ID} and type = 'handled' and created_at > ${moment.recapFrom})::int as quiet`.catch(() => []) : [];
  // Where you were while away: your calendar for that stretch, at the top of "what changed".
  const cal = away && !away.live ? await calendarWhileAway(new Date(away.session.started_at), away.end).catch(() => null) : null;
  const calLine = cal?.events.length ? `On your calendar while you were out: ${cal.events.slice(0, 4).map((e) => phrase(e)).join("; ")}${cal.events.length > 4 ? `, and ${cal.events.length - 4} more` : ""}.` : "";
  const chapters = ((brief?.stats as unknown as { chapters?: Mark[] } | undefined)?.chapters ?? []).filter((c) => c && c.key);

  return (
    <main className="shell brief-page">
      <Nav on="today" profile={profile} />
      {tabs}
      <header className="b-hero">
        {/* The brief's time lives up here, so the status line under the greeting stays one line. */}
        <div className="b-eyebrow">{[
          back !== undefined || (away && !away.live) ? "Welcome back" : brief && !isToday(brief.created_at) ? null : new Date().toLocaleDateString("en-US", { weekday: "long", timeZone: TZ }),
          brief ? `${isToday(brief.created_at) ? made : tabLabel(brief.created_at)} brief` : null,
        ].filter(Boolean).join(" · ")} <span className="live sm" /></div>
        <h1>Good {partOfDay()}, {name}</h1>
        {focus ? <p className="b-focus">{focus.line}</p> : <p className="sub">{items.length ? `${plural(items.length, "thing needs", "things need")} you.` : "Nothing needs you right now."}</p>}
        <BriefStatus madeAt={made || null} last={beat.last ? fmtTime(beat.last) : null} next={fmtTime(beat.next)}
          voicing={!!brief && !brief.has_audio && !!brief.spoken_text && !!process.env.ELEVENLABS_API_KEY} newer={newer.length} />
        {brief && (brief.has_audio || process.env.ELEVENLABS_API_KEY) ? (
          <Player madeAt={made} src={brief.has_audio ? `/audio/${brief.id}` : null} chapters={chapters} />
        ) : brief?.spoken_text ? (
          <div style={{ marginTop: 12 }}><Listen text={brief.spoken_text} label="Listen to your brief" /></div>
        ) : null}
      </header>

      {away && !away.live ? (
        <AwayBlock r={away} agentDone={t.agentDone} extra={[calLine, since ? movedLine : ""].filter(Boolean)} />
      ) : (summary && since) || calLine ? (
        <section className="b-changed" id="ch-changed">
          <div className="h">{calLine ? "While you were away" : <>What&apos;s changed since your last brief · {made}</>}</div>
          {calLine ? <p>{calLine}</p> : null}
          {summary && since ? <p>{summary}</p> : null}
        </section>
      ) : null}

      <section className="lb" id="ch-needs">
        <div className="b-label">{firstLabel} <span className="n">{focusRows.length}</span></div>
        {(() => {
          const bits = [peopleWaiting.length + agents.length && `${peopleWaiting.length + agents.length} waiting on others`, resolved.length && `${resolved.length} resolved`, since && changes.length && [nNew && `${nNew} new`, nUpd && `${nUpd} updated`].filter(Boolean).join(", ")].filter(Boolean);
          return bits.length ? <p className="b-digest">{bits.join(" · ")}</p> : null;
        })()}
        {focusRows.length ? (
          <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={focusRows} />
        ) : <p className="hint">{light && canWait.length ? "Nothing that can\u2019t wait. The rest is below, for Monday." : "You\u2019re clear."}</p>}
      </section>
      {time ? <TimeLine t={time} /> : null}
      {alsoRows.length ? (
        <section className="lb" id="ch-also">
          <div className="b-label">Also needs you <span className="n">{alsoRows.length}</span></div>
          <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={alsoRows} />
        </section>
      ) : null}

      {week ? (
        <section className="lb" id="ch-week">
          <div className="b-label">Your week</div>
          <p className="b-week">
            {week.mine || week.auto ? `You closed ${plural(week.mine, "thing")} this week, and ${week.auto} more wrapped up without you.` : "A quiet week."}
            {week.quiet ? ` Brief Me handled ${plural(week.quiet, "thing")} quietly.` : ""}
            {` ${items.length ? `${plural(items.length, "thing is", "things are")} still open going into next week.` : "Nothing is rolling into next week."}`}
          </p>
        </section>
      ) : null}

      {ahead.length ? (
        <section className="lb" id="ch-ahead">
          <div className="b-label">{aheadLabel} <span className="n">{ahead.length}</span></div>
          <p className="b-digest">Meetings to prep, clashes, and things you said you&apos;d do.</p>
          <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={withPeople(decorate(ahead))} />
        </section>
      ) : null}

      {slipping.length ? (
        <section className="lb" id="ch-slipping">
          <div className="b-label">Slipping <span className="n">{slipping.length}</span></div>
          <p className="b-digest">Going stale. Open one to make it smaller, hand it off, move it or drop it.</p>
          <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={withPeople(decorate(slipping)).map((i) => {
            const sl = typeof i.context?.slipping === "object" ? i.context.slipping : null;
            const why = sl?.why ?? i.context?.inferred?.evidence;
            return why ? { ...i, summary: why } : i;
          })} />
        </section>
      ) : null}
      {canWait.length ? (
        <section className="lb" id="ch-later">
          <div className="b-label">Can wait till Monday <span className="n">{canWait.length}</span></div>
          <p className="b-digest">Nothing here needs you before then. It&apos;ll be at the top of Monday&apos;s brief.</p>
          <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={canWait} />
        </section>
      ) : null}

      {peopleWaiting.length || agents.length ? (
        <section className="lb" id="ch-waiting">
          <div className="b-label">Waiting on others <span className="n">{peopleWaiting.length + agents.length}</span></div>
          {agents.length ? <Rows brief triageable={false} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} items={agents} /> : null}
          <ul className="lb-list">
            {peopleWaiting.map((w) => {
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
        <section className="lb" id="ch-resolved">
          <div className="b-label">Resolved since {made} <span className="n">{resolved.length}</span></div>
          <ul className="lb-list done">
            {resolved.map((c) => (
              <li key={c.id}>
                <a href={c.source_url ?? "#"} target="_blank" rel="noreferrer">
                  <span className="t"><s>{c.title}</s></span>
                  <span className="m">{closedByKevin(c.closed_reason) ? `You closed it · ${c.closed_reason}` : (c.source === "claude" || c.source === "codex") && c.did ? `${c.source === "codex" ? "Codex" : "Claude"} finished: ${c.did}` : `Wrapped up without you · ${c.closed_reason ?? ""}`}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {inbox && inbox.mode !== "off" && (inbox.suggested.length || inbox.archived.length) ? (
        <>
          <Inbox mode={inbox.mode} rules={inbox.rules} keep={inbox.keep} suggested={inbox.suggested.map(ibRow)} archived={inbox.archived.map(ibRow)} canArchive={inbox.canArchive}
            reconnect={inbox.needsReconnect} findUrls={inbox.findUrls} undoDays={UNDO_DAYS} />
        </>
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
              <p className="hint">Low-signal mail I didn&apos;t bring to you. I didn&apos;t move these: they&apos;re still in your inbox. Anything I archived is listed under Inbox above.</p>
              <ul>{filtered.map((h, i) => <li key={i}>{h.summary.replace(/\.$/, "")}<small>{clock(h.created_at)}</small></li>)}</ul>
            </details>
          ) : null}
        </section>
      ) : null}

      <footer className="b-end">
        <p className="b-meta">That&apos;s everything · next check {fmtTime(beat.next)}</p>
        <QuickChecks first={t.blind} max={checks === "more" ? 10 : 3} />
        <Scorecard s={t.score} />
        {items.length ? <div className="nextsteps"><Link className="btn primary" href="/triage?one">Triage {plural(items.length, "thing")} →</Link></div> : null}
      </footer>

      <ModeDock briefId={brief?.id} suggestions={moment.key === "friday_wrap" ? ["What can wait till Monday?", "What did I get done this week?", "Anything I need to handle this weekend?"]
          : moment.key === "monday_morning" ? ["What happened over the weekend?", "What should I focus on this week?", "Which meetings need prep?"]
          : light ? ["Does anything really need me this weekend?", "What's first on Monday?"]
          : ["What changed since this morning?", "What needs me most right now?", "What can wait until tomorrow?"]} />
    </main>
  );
}
