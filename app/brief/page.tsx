import Link from "next/link";
import { TaskNewsLines } from "../spread";
import { VOICE_EAGERLY } from "@/lib/audio";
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
import { DayList } from "./day";
import { calendarDay } from "@/lib/blocks";
import { WaitingList, SlipList, type WaitRow, type SlipRow } from "./lists";
import { busyRun, dayShape, hmFull, tomorrowShape } from "@/lib/day";
import { focusRank } from "@/lib/focus";
import { AwayBlock, awayBits } from "../receipt";
import { BriefStatus } from "../status";
import { QuickChecks } from "../quickcheck";
import { BriefLog, type LogEntry } from "./log";
import { Inbox, type InboxRow } from "./inbox";
import { QuietTasks } from "../sched";
import { quietTasks } from "@/lib/sched";
import { quietLine } from "@/lib/schedtask";
import { BehindTheScenes, type Wrapped } from "./fyi";
import { goalTone } from "../goals";
import { GoalNews } from "./goalnews";
import { activeGoals, goalMatcher, listGoals } from "@/lib/goals";
import { loadFyi, type Fyi } from "@/lib/fyi";
import { inboxState, KIND_LABEL, UNDO_DAYS, type Cleanup } from "@/lib/cleanup";
import { fmtTime } from "@/lib/away";
import { sinceWords } from "@/lib/catchup";
import { batchLine, macWhileAwayLine } from "@/lib/awaybatch";
import { renderMarkdown } from "@/lib/md";
import { sql, USER_ID } from "@/lib/db";
import { assignedSummary } from "@/lib/missive";
import { AssignedLine } from "../missivepanel";
import { TZ, ago, clock, loadToday, partOfDay, plural, closedByKevin } from "@/lib/today";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { morning: "Morning brief", evening: "Evening brief", back_from_away: "Welcome-back brief", adhoc: "Catch-up brief" };
const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", calendar: "Calendar", claude: "Claude", github: "GitHub", linear: "Linear", asana: "Asana" };
const day_ = (d: Date | string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
const isToday = (d: Date | string) => day_(d) === day_(new Date());
const tabLabel = (d: Date | string) => isToday(d) ? clock(d) : `${new Date(d).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })} ${clock(d)}`;

type Change = "new" | "updated" | "carried";
const NO_FYI: Fyi = { since: "", kept: 0, archived: 0, scores: [], senders: [], mails: {}, legacy: [], waiting: 0 };
const changeOf = (first: string | undefined, last: string | undefined, since: Date | null): Change => {
  if (!since || !first) return "carried";
  if (new Date(first) > since) return "new";
  if (last && new Date(last).getTime() - since.getTime() > 60_000) return "updated";
  return "carried";
};

/**
 * One living brief. "Now" is always built from the current items, with each item marked new, updated or
 * carried over since the last saved version. Saved versions open from the Live pill, read-only.
 */
export default async function BriefPage({ searchParams }: { searchParams: Promise<{ v?: string; back?: string; log?: string; checks?: string }> }) {
  const { v, log, checks, back } = await searchParams;
  const t = await loadToday();
  const { profile, brief, beat, items, waitingRows, newer, filtered, keptEmails, sent, closedAll, versions, agentMoving, ahead, slipping, focus, time, name, away } = t;
  const onLog = log !== undefined || !!v;

  // The brief is always live, so there are no tabs: earlier versions open from the Live pill (app/livepill.tsx).
  const tabs = <p className="b-back"><Link href="/brief">← Today&apos;s brief</Link></p>;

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
        <Nav on="today" profile={profile} crumb={[{ label: "Brief", href: "/brief" }, { label: "Earlier briefs" }]} />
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
        <Nav on="today" profile={profile} crumb={[{ label: "Brief", href: "/brief" }, { label: "Earlier briefs", href: "/brief?log" }, { label: old ? `${KIND[old.kind] ?? "Brief"}, ${day_(old.created_at)}` : "Earlier version" }]} />
        {tabs}
        {old ? (
          <>
            <p className="b-meta" style={{ marginTop: 4 }}><Link href="/brief?log">All earlier briefs</Link> · {KIND[old.kind] ?? "Brief"} · {day_(old.created_at)} {clock(old.created_at)} · <Link href="/brief">See it now →</Link></p>
            <article className="brief-body archived" dangerouslySetInnerHTML={{ __html: renderMarkdown(old.body_md) }} />
          </>
        ) : <p className="sub">That version is gone.</p>}
      </main>
    );
  }

  const since = brief ? new Date(brief.created_at) : null;
  const canSend = !!(await gmailConnected().catch(() => null));
  // Goals (Paper Pa16 C): every row carries the goal it feeds, with a ring when it's a guess.
  const goalList = await listGoals().catch(() => []);
  const goalOf = goalMatcher(goalList);
  const goalOpts = activeGoals(goalList).map((g) => ({ id: g.id, name: g.name, tone: goalTone(g) }));
  const decorate = (list: typeof items) => list.map((it) => {
    const ch = changeOf(it.first, it.last, since);
    const days = it.first ? Math.max(1, Math.round((Date.now() - new Date(it.first).getTime()) / 86_400_000)) : 1;
    const c = it.context;
    const noteFresh = c?.change && (!c.change_at || !since || new Date(c.change_at) > since);
    const change = ch === "updated" ? (noteFresh ? c!.change! : (it.source === "claude" || it.source === "codex") && c?.did ? `Since last brief: ${c.did}` : `New activity ${ago(new Date(it.last!))}`) : null;
    const newLinked = since ? (it.linked ?? []).filter((l) => l.first && new Date(l.first) > since).length : 0;
    const badge = ch === "new" ? "new" as const : ch === "updated" ? "updated" as const : since && days >= 1 && it.first && new Date(it.first) < since ? "rolled" as const : undefined;
    return { ...it, ch, badge, days, change, newLinked, goal: goalOf(it as never),
      note: ch === "new" ? `new ${ago(new Date(it.first!))}` : ch === "updated" ? `updated ${ago(new Date(it.last!))}` : it.first ? `open since ${day_(it.first)}` : it.age };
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
  const resolved = since ? closedAll.filter((c) => new Date(c.closed_at) > since && !/^\[(subagent|system|internal)/i.test(c.title)) : [];
  const changes = [nNew && `${nNew} new`, nUpd && `${nUpd} updated`, resolved.length && `${resolved.length} resolved`].filter(Boolean) as string[];
  const peopleWaiting = waitingRows.filter((w) => !w.who.startsWith("Claude"));
  // Plumbing titles (subagent hand-backs, system notes) never read as news.
  const junk = (t: string) => /^\[(subagent|system|internal)/i.test(t) || /^the text below is/i.test(t);
  const names = (all: { title: string }[], n = 2, xs = all.filter((x) => !junk(x.title))) => xs.slice(0, n).map((x) => x.title.replace(/\.$/, "")).join("; ") + (xs.length > n ? `, and ${xs.length - n} more` : "");
  const newOnes = everything.filter((m) => m.ch === "new"), updOnes = everything.filter((m) => m.ch === "updated");
  const newLine = newOnes.length ? `New: ${names(newOnes)}.` : "";
  const movedLine = [
    updOnes.length ? `Moved: ${updOnes.slice(0, 2).map((u) => `${u.title.replace(/\.$/, "")} (${(u.change ?? "").replace(/\.$/, "")})`).join("; ")}${updOnes.length > 2 ? `, plus ${updOnes.length - 2} more` : ""}.` : "",
    resolved.length ? `Resolved: ${names(resolved)}.` : "",
  ].filter(Boolean).join(" ");
  const summary = [newLine, movedLine].filter(Boolean).join(" ");
  const made = brief ? clock(brief.created_at) : "";
  const inbox = await inboxState().catch(() => null);
  const missive = await assignedSummary().catch(() => null);
  const ibRow = (c: Cleanup): InboxRow => ({
    id: c.id, sender: c.sender, who: c.sender_name ?? c.sender, subject: c.subject ?? "", kind: KIND_LABEL[c.kind] ?? "Bulk mail", kindKey: c.kind, reason: c.reason, url: c.source_url,
    when: isToday(c.acted_at ?? c.created_at) ? clock(c.acted_at ?? c.created_at) : tabLabel(c.acted_at ?? c.created_at), by: c.archived_by,
  });

  // Where in the week this is (lib/week.ts). Friday afternoon and the weekend split what needs you into
  // what can't wait and what can wait till Monday; Friday also recaps the week; Monday looks at the week.
  const moment = momentNow();
  const light = waitsForMonday(moment);
  const urgentNow = (i: (typeof marked)[number]) => i.urgency === "now" || i.urgency === "today";
  // "Catch me up" (Paper Pa21): opened by coming back from Away or Vacation, the brief starts with what came in
  // since you left, and everything it already had follows under "The rest of your brief".
  const catching = back !== undefined && !!away && !away.live && away.session.mode !== "focus" && Date.now() - new Date(away.end).getTime() < 3 * 3600_000;
  const leftAt = catching ? new Date(away.session.started_at).getTime() : Infinity;
  const cameIn = new Set(catching ? away.cameIds : []);
  const isIn = (i: { id: string; first?: string }) => cameIn.has(i.id) || (!!i.first && new Date(i.first).getTime() >= leftAt);
  const caught = catching ? [...marked, ...withPeople(decorate([...ahead, ...slipping]))].filter((i) => isIn(i) || (i.linked ?? []).some(isIn))
    // The heading already says these came in while you were away, so no New or Rolled over tag on each row.
    .map((i) => ({ ...i, badge: undefined })) : [];
  const inCatchUp = new Set(caught.map((i) => i.id));
  const older = catching ? marked.filter((i) => !inCatchUp.has(i.id)) : marked;
  const firstUp = light ? older.filter(urgentNow) : older;
  const canWait = light ? older.filter((i) => !urgentNow(i)) : [];
  const firstLabel = moment.key === "friday_wrap" ? "Before the weekend" : light ? "Only if it can\u2019t wait" : "Where to focus";
  // Where to focus: the check-in's picks (each with its reason), else the top three. The rest follows.
  // A focus pick carries the check-in's reason for it in place of the item summary.
  const withWhy = <T extends (typeof marked)[number]>(i: T): T => (i.context?.focus?.why ? { ...i, summary: i.context.focus.why } : i);
  const aheadLabel = moment.key === "monday_morning" || moment.key === "sunday_evening" ? "Your week ahead" : moment.key === "friday_wrap" ? "Coming up, incl. the weekend" : "Coming up";
  const KEV = "^(Done |Draft approved |Not important \\(you said)";
  const [week] = moment.key === "friday_wrap" && moment.recapFrom ? await sql()<{ mine: number; auto: number; quiet: number }[]>`
    select (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${moment.recapFrom} and closed_reason ~ ${KEV})::int as mine,
           (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${moment.recapFrom} and coalesce(closed_reason, '') !~ ${KEV})::int as auto,
           (select count(*) from events where user_id = ${USER_ID} and type = 'handled' and created_at > ${moment.recapFrom})::int as quiet`.catch(() => []) : [];
  // Where you were while away: your calendar for that stretch, at the top of "what changed".
  // The batch Kevin handed Claude before leaving (lib/awaybatch.ts): one line, and its results stand in for the generic agent line.
  const claudeLine = away && !away.live ? [
    await batchLine(new Date(away.session.started_at).toISOString()).catch(() => ""),
    await macWhileAwayLine(new Date(away.session.started_at).toISOString(), new Date(away.end).toISOString()).catch(() => ""),
  ].filter(Boolean).join(" ") : "";
  const awayWorthOpening = !!away && !away.live && (!!claudeLine || away.needs.length > 0 || away.interrupts > 0 || away.updated.length > 0 || t.agentDone.length > 0)
    && (!away.end || Date.now() - new Date(away.end).getTime() < 3 * 3600_000);
  const cal = away && !away.live ? await calendarWhileAway(new Date(away.session.started_at), away.end).catch(() => null) : null;
  const calLine = cal?.events.length ? `On your calendar while you were out: ${cal.events.slice(0, 4).map((e) => phrase(e)).join("; ")}${cal.events.length > 4 ? `, and ${cal.events.length - 4} more` : ""}.` : "";
  // Name where you were when the calendar knows: one event in the stretch reads "While you were at Coffee with Steve".
  const solo = cal?.events.filter((e) => !e.allDay && (e.kind === "meeting" || e.kind === "event")) ?? [];
  const awayWhere = solo.length === 1 ? `While you were at ${solo[0].title.replace(/[.\s]+$/, "")}` : "While you were away";
  const chapters = ((brief?.stats as unknown as { chapters?: Mark[] } | undefined)?.chapters ?? []).filter((c) => c && c.key);

  // ---- Needs you, grouped by when you can get to it (Paper: "Brief, tightened (Dec 8)", E) ----------------
  const day = await dayShape().catch(() => null);
  // Evenings (Paper: "On the go", G): tomorrow's strip, and Needs you reads Tonight / Before tomorrow's first meeting / Later this week.
  const hourPT = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  const evening = !day && hourPT >= 17;
  const tmr = evening ? await tomorrowShape().catch(() => null) : null;
  const dayList = await calendarDay().catch(() => null);
  const tmrFirst = tmr?.blocks.find((b) => b.kind === "busy") ?? null;
  const run = day ? busyRun(day) : null;
  const leadsNow = (i: (typeof marked)[number]) => focusRank(i.context) !== null || i.urgency === "now";
  const nowRows = (light ? firstUp : firstUp.filter(leadsNow)).map(withWhy);
  const restRows = light ? [] : firstUp.filter((i) => !leadsNow(i));
  const endOfDay = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: TZ })}T23:59:00-08:00`).getTime();
  const decoratedAhead = withPeople(decorate(ahead.filter((i) => !inCatchUp.has(i.id))));
  const meetingAt = (i: (typeof decoratedAhead)[number]) => (i.context?.ahead === "meeting" && i.context.meeting?.start ? new Date(i.context.meeting.start).getTime() : null);
  const prepRows = decoratedAhead.filter((i) => { const m = meetingAt(i); return m !== null && m > Date.now() && m < endOfDay; });
  const aheadRows = decoratedAhead.filter((i) => !prepRows.includes(i));
  const todayRows = restRows.filter((i) => i.urgency === "today" || (i.due && i.due === day_(new Date())));
  const laterRows = restRows.filter((i) => !todayRows.includes(i));
  const laterWindow = day && run ? day.windows.find((w) => w.start >= run.end) : null;
  const nowLabel = light ? firstLabel
    : evening ? "Tonight"
    : day?.nextBusy ? `Before ${hmFull(day.nextBusy.start)}${day.current ? " · your open window now" : ""}` : "Now";
  const todayLabel = evening ? (tmrFirst ? `Before ${hmFull(tmrFirst.start)} tomorrow` : "Tomorrow") : laterWindow ? `In your ${hmFull(laterWindow.start)} window` : "Later today";
  const laterLabel = evening ? "Later this week" : "Can wait till tomorrow";
  const needsN = nowRows.length + prepRows.length + todayRows.length + laterRows.length;
  const rowsProps = { brief: true, triageable: false, canWrite: canWriteNow(), canSend, later: profile.later_defaults, goals: goalOpts } as const;
  const [lead, ...nowRest] = nowRows;

  // The catch-up itself. A row can carry connected items that also came in, so those count too: the numbers
  // match what Away said it held.
  const cuNeeds = caught.filter((i) => i.kind !== "fyi" && (urgentNow(i) || focusRank(i.context) !== null)).map(withWhy);
  const cuWait = caught.filter((i) => !cuNeeds.some((x) => x.id === i.id));
  const countIn = (rows: typeof caught) => rows.reduce((n, i) => n + Math.max(1, (isIn(i) ? 1 : 0) + (i.linked ?? []).filter(isIn).length), 0);
  const cuN = countIn(cuNeeds), cuW = countIn(cuWait);
  const cuSince = catching ? sinceWords(away.session.started_at) : "";
  const doneLine = catching ? claudeLine || (t.agentDone.length ? `${t.agentDone.length === 1 ? "An agent finished" : `Agents finished ${t.agentDone.length} things`}: ${t.agentDone.slice(0, 2).map((x) => x.replace(/\.$/, "")).join("; ")}.` : "") : "";

  // Your goals: only what changed since the last brief (goals design, screen 4).
  const goalRows = await import("@/lib/goalweek").then((m) => m.goalNews()).catch(() => []);

  // Triage from the dock: just the ones that can't wait, or everything.
  const triageOffer = items.length ? { total: items.length } : null;

  // Waiting on others and Slipping, compact.
  const daysSince = (iso?: string) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : 0);
  const waitRows: WaitRow[] = [
    ...agents.map((a) => ({ id: a.id, who: (a.counterparty ?? "Claude").replace(/^(Claude|Codex): /, "Claude · "), what: a.title, age: a.age, url: a.source_url, days: daysSince(a.first), badge: a.ch === "new" ? "New" : undefined, person: false })),
    ...peopleWaiting.map((w) => ({ id: w.id, who: w.who, what: w.what, age: w.age, url: w.url ?? null, days: daysSince(w.first), badge: changeOf(w.first, w.last, since) === "new" ? "New" : undefined, person: !w.who.startsWith("Agent"), wait: "wait" in w ? w.wait : undefined, handoff: "handoff" in w ? w.handoff ?? undefined : undefined, when: "when" in w ? w.when : undefined, held: "held" in w ? w.held : undefined })),
  ];
  const slipNow = slipping.filter((i) => !inCatchUp.has(i.id));
  const slipItems = withPeople(decorate(slipNow));
  const nextBack = waitRows.map((w) => w.wait).filter((w) => !!w).sort((a, b) => a!.at.localeCompare(b!.at))[0]?.day ?? null;
  const nextBackWords = nextBack ? `next one back ${nextBack === "Today" || nextBack === "Tomorrow" ? nextBack.toLowerCase() : nextBack}` : "";
  const slipRows: SlipRow[] = slipNow.map((i) => {
    const sl = typeof i.context?.slipping === "object" ? i.context.slipping as { why?: string; rolled_days?: number } : null;
    const days = sl?.rolled_days ?? i.context?.inferred?.rolled_days ?? (i.first ? daysSince(i.first) || null : null);
    return { id: i.id, title: i.title, why: sl?.why ?? i.context?.inferred?.evidence ?? null, days, tool: i.source };
  });

  // Behind the scenes (Paper Pa12): one FYI line at the very end. What I kept out (scored), what I archived,
  // and what wrapped up without you. Things Kevin closed himself never show here as Brief Me's doing.
  const fyiData = await loadFyi(since).catch(() => null);
  const wrapped: Wrapped[] = resolved.filter((c) => !closedByKevin(c.closed_reason)).map((c) => ({
    title: c.title.replace(/\.$/, ""),
    how: (c.source === "claude" || c.source === "codex") && c.did ? `${c.source === "codex" ? "Codex" : "Claude"} finished` : (c.closed_reason ?? "").replace(/\.$/, "").slice(0, 60) || "wrapped up",
  }));
  const quiet = await quietTasks(new Date(Date.now() - 86400_000)).catch(() => []);
  const quietSays = quietLine(quiet);
  const fyiSentence = (() => {
    if (!fyiData) return "";
    const from = since ? `since ${made}` : "in the last day";
    const kept = fyiData.kept || keptEmails;
    const bits = [kept ? `kept ${plural(kept, "email")} out of your brief` : "", fyiData.archived ? `moved ${fyiData.archived} out of your inbox` : ""].filter(Boolean);
    return bits.length ? `I ${bits.join(" and ")} ${from}.` : wrapped.length ? `${plural(wrapped.length, "thing")} wrapped up without you ${from}.` : "";
  })();

  const showFyi = !!(fyiData && (fyiData.kept || fyiData.archived || fyiData.legacy.length || wrapped.length)) || quiet.length > 0;
  const keptN = (fyiData?.kept ?? 0) || keptEmails;
  const fyiLabel = keptN ? `${plural(keptN, "email")} kept out` : fyiData?.archived ? `${plural(fyiData.archived, "email")} moved out of your inbox` : wrapped.length ? `${plural(wrapped.length, "thing")} wrapped up without you` : "Handled quietly";

  const taskNewsNow = await import("@/lib/tasks").then((m) => m.taskNews()).catch(() => ({ moved: null, stuck: null, spread: null }));
  return (
    <main className="shell brief-page">
      <Nav on="today" profile={profile} score={t.score} crumb={[{ label: "Brief" }]} />
      {/* Paper "Brief, decluttered top (Dec 9)": greeting, focus line, one Listen + time row, one faint away line.
          "Up to date" and earlier briefs live in the Live pill. */}
      <header className="b-hero calm-top">
        <h1>{catching ? "Welcome back" : `Good ${partOfDay()}`}, {name}</h1>
        {catching ? (
          <p className="b-focus cu-line">Since {cuSince}, {cuN ? <><b>{plural(cuN, "thing needs", "things need")} you</b>{cuW ? ` and ${cuW} can wait` : ""}.</> : cuW ? <>nothing urgent came in. {cuW === 1 ? "1 thing" : `${cuW} things`} can wait.</> : "nothing new needs you."}{doneLine ? ` ${doneLine}` : ""}</p>
        ) : focus ? <p className="b-focus">{focus.line}</p> : <p className="sub">{items.length ? `${plural(items.length, "thing needs", "things need")} you.` : "Nothing needs you right now."}</p>}
        <div className="b-listen row1">
          {brief && (brief.has_audio || process.env.ELEVENLABS_API_KEY) ? (
            <Player madeAt={made} src={brief.has_audio || (brief.spoken_text && process.env.ELEVENLABS_API_KEY) ? `/audio/${brief.id}` : null} lazy={!brief.has_audio} chapters={chapters} pill />
          ) : brief?.spoken_text ? <Listen text={brief.spoken_text} label="Listen" /> : null}
          {time ? <TimeLine t={time} compact /> : null}
        </div>
        <BriefStatus madeAt={made || null} last={beat.last ? fmtTime(beat.last) : null} next={fmtTime(beat.next)} quiet
          voicing={!!brief && !brief.has_audio && !!brief.spoken_text && VOICE_EAGERLY.has(brief.kind) && !!process.env.ELEVENLABS_API_KEY} newer={newer.length} />
        {away && !away.live ? (
          // Open on its own when something happened while away (needs you, an interruption, Claude finished
          // something), and only in the first few hours back. "Nothing came in" stays one line.
          <details className="awayline b-awayline" open={(!catching && awayWorthOpening) || undefined}>
            <summary>{awayWhere}: {[...awayBits(away), ...(claudeLine && !catching ? [claudeLine.split(".")[0]] : [])].join(", ")}<span className="more"> · Details</span></summary>
            <AwayBlock r={away} agentDone={claudeLine || catching ? [] : t.agentDone} extra={[catching ? "" : claudeLine, calLine, since ? movedLine : ""].filter(Boolean)} />
          </details>
        ) : (summary && since) || calLine ? (
          <details className="awayline b-awayline">
            <summary>{calLine ? "While you were away" : `Since your ${made} brief`}: {changes.length ? changes.join(", ") : "your calendar"}<span className="more"> · Details</span></summary>
            <section className="b-changed">
              {calLine ? <p>{calLine}</p> : null}
              {summary && since ? <p>{summary}</p> : null}
            </section>
          </details>
        ) : null}
      </header>
      <TaskNewsLines news={taskNewsNow} />

      {catching && caught.length ? (
        <section className="lb needs cu" id="ch-catchup">
          <div className="b-label">Came in while you were away{cuN ? <span className="n">{cuN} {cuN === 1 ? "needs" : "need"} you</span> : null}</div>
          {cuNeeds.length ? <Rows {...rowsProps} items={cuNeeds} /> : null}
          {cuWait.length ? (
            <details className="grp fold" open={!cuNeeds.length || undefined}>
              <summary><span>{cuW} that can wait</span><span className="m">Show ›</span></summary>
              <Rows {...rowsProps} items={cuWait} />
            </details>
          ) : null}
        </section>
      ) : null}
      {catching ? (
        <div className="cu-rest">
          <div className="b-label">The rest of your brief</div>
          {focus ? <p className="b-focus">{focus.line}</p> : null}
        </div>
      ) : null}

      {checks !== undefined && t.blind ? <QuickChecks first={t.blind} max={checks === "more" ? 10 : 3} /> : null}

      {dayList ? <DayList day={dayList} /> : null}

      {catching && caught.length && needsN === 0 ? null : <section className="lb needs" id="ch-needs">
        <div className="b-label">{catching && caught.length ? "From before, still needs you" : "Needs you"} <span className="n">{needsN}</span>{needsN > 3 && !light ? <span className="hint-r">sorted by when you can get to it</span> : null}</div>
        {needsN === 0 ? <p className="hint">{light && canWait.length ? "Nothing that can’t wait. The rest is below, for Monday." : "You’re clear."}</p> : null}
        {nowRows.length ? (
          <div className="grp">
            <div className="grp-h now">{nowLabel}</div>
            <div className="lead"><Rows {...rowsProps} items={[lead]} /></div>
            {nowRest.length ? <Rows {...rowsProps} items={nowRest} /> : null}
          </div>
        ) : null}
        {prepRows.length ? (
          <div className="grp">
            <div className="grp-h">Before your meetings · {prepRows.length}</div>
            <Rows {...rowsProps} items={prepRows} />
          </div>
        ) : null}
        {todayRows.length ? (
          <div className="grp">
            <div className="grp-h">{todayLabel} · {todayRows.length}</div>
            <Rows {...rowsProps} items={todayRows} />
          </div>
        ) : null}
        {laterRows.length ? (
          <details className="grp fold">
            <summary><span>{laterLabel} · {laterRows.length}</span><span className="m">Show ›</span></summary>
            <Rows {...rowsProps} items={laterRows} />
          </details>
        ) : null}
      </section>}

      <GoalNews items={goalRows} />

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

      {aheadRows.length ? (
        <section className="lb" id="ch-ahead">
          <div className="b-label">{aheadLabel} <span className="n">{aheadRows.length}</span></div>
          <Rows {...rowsProps} items={aheadRows} />
        </section>
      ) : null}

      {canWait.length ? (
        <details className="lb grp fold" id="ch-later">
          <summary><span>Can wait till Monday · {canWait.length}</span><span className="m">Show ›</span></summary>
          <Rows {...rowsProps} items={canWait} />
        </details>
      ) : null}

      {/* One line each, closed: what you're waiting on, what keeps rolling over, and (below) what was kept out. */}
      {waitRows.length || slipRows.length || showFyi ? (
        <section className="lb cw" id="ch-waiting">
          <div className="b-label">Can wait</div>
          {waitRows.length ? (
            <details className="grp fold">
              <summary><span>{waitRows.length} you&apos;re waiting on</span><span className="m">{nextBackWords ? <i>{nextBackWords}</i> : null} ›</span></summary>
              <WaitingList rows={waitRows} show={waitRows.length} items={t.waitingItems} rowsProps={rowsProps} />
            </details>
          ) : null}
          {slipRows.length ? (
            <details className="grp fold" id="ch-slipping">
              <summary><span>{slipRows.length} {slipRows.length === 1 ? "task keeps" : "tasks keep"} rolling over</span><span className="m">›</span></summary>
              <SlipList rows={slipRows} items={slipItems} rowsProps={rowsProps} />
            </details>
          ) : null}
          {showFyi ? (
          <BehindTheScenes label={fyiLabel} data={fyiData ?? NO_FYI} wrapped={wrapped} sentence={fyiSentence}
            tasks={quietSays ? <QuietTasks head={quietSays.head} names={quietSays.names} rows={quiet.map((q) => ({ key: q.key, name: q.name, at: q.at, note: `${q.n === 1 ? "Ran once" : `Ran ${q.n} times`}, ${q.changed ? "kept out of your brief" : "nothing changed"}` }))} /> : null}
            rules={inbox && inbox.mode !== "off" ? (
              <Inbox mode={inbox.mode} rules={inbox.rules} keep={inbox.keep} suggested={inbox.suggested.map(ibRow)} archived={inbox.archived.map(ibRow)} canArchive={inbox.canArchive}
                reconnect={inbox.needsReconnect} findUrls={inbox.findUrls} undoDays={UNDO_DAYS} />
            ) : undefined} />
          ) : null}
        </section>
      ) : null}

      {missive && missive.open ? (
        <section className="lb mv-sec"><AssignedLine open={missive.open} /></section>
      ) : null}
      <div className="quietfoot" />

      <ModeDock briefId={brief?.id} triage={triageOffer} suggestions={moment.key === "friday_wrap" ? ["What can wait till Monday?", "What did I get done this week?", "Anything I need to handle this weekend?"]
          : moment.key === "monday_morning" ? ["What happened over the weekend?", "What should I focus on this week?", "Which meetings need prep?"]
          : light ? ["Does anything really need me this weekend?", "What's first on Monday?"]
          : ["What changed since this morning?", "What needs me most right now?", "What can wait until tomorrow?"]} />
    </main>
  );
}
