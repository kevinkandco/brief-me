import Link from "next/link";
import { Fragment, Suspense } from "react";
import { EventFromQuery } from "./eventpanel";
import { BlockFromQuery } from "./blockpanel";
import { panelBlocks } from "@/lib/blockpanel";
import { evKey } from "@/lib/evkey";
import { PrepFromQuery } from "./prep";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Nav } from "./nav";
import { setMode } from "./actions";
import { Alerts } from "./alerts";
import { Guard } from "./guard";
import { Icon } from "./icons";
import { BlockMenu, type ListTask, type ListFrom } from "./blockmenu";
import { allReading } from "@/lib/readkey";
import { EventMenu, HeldRow, HiddenLine } from "./heldrow";
import { ModeDock } from "./dock";
import { StartHere } from "./starthere";
import { IDEAS_COOKIE } from "@/lib/ideatime";
import { SpreadLine, TaskNewsLines } from "./spread";
import { after } from "next/server";
import { briefName as briefNameOf, listenLength } from "@/lib/briefname";
import { calendarDay, heldToday, startDueBlock, type DayRow } from "@/lib/blocks";
import { clock as listTime, hm, hmFull } from "@/lib/day";
import { focusRank } from "@/lib/focus";
import { AwayLine, receiptLead } from "./receipt";
import { vapidPublicKey } from "@/lib/notify";
import { catchUpWorth, fmtTime, untilLabelOf } from "@/lib/away";
import { callAfter, focusPicks, todayRest, getWorking, smallThings, suggestSmallOn } from "@/lib/modes";
import { runningDispatches } from "@/lib/firewall";
import { ClaudeInPlace } from "./claudenow";
import { clock, loadToday, partOfDay, plural } from "@/lib/today";
import { GoalMark } from "./goaltag";
import { cap, isEvenings, num } from "@/lib/goalline";

const dur = (s: number, e: number) => { const m = Math.round((e - s) / 60_000); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`; };
import { sql, USER_ID } from "@/lib/db";

export const dynamic = "force-dynamic";

// Only what the peek needs, as plain strings for the client.
const row = (r: { id: string; title: string; source: string | null; why: string | null; at: Date }) => ({ id: r.id, title: r.title, source: r.source, why: r.why, at: new Date(r.at).toISOString() });


/**
 * Home (Paper "Simpler home + left nav", Dec 10): where you come for direction. Greeting, one status line, the
 * brief as a Listen pill, ONE contextual next step, then the rest of today with free stretches you can block.
 * No Needs you list here: that lives in the left nav. Step away · Ask · Triage sit in the dock.
 */
export default async function Calm({ searchParams }: { searchParams: Promise<{ item?: string; triage?: string; peek?: string; back?: string }> }) {
  const sp = await searchParams;
  // Old links (interrupt alerts, "triage" in Claude) land on the triage screen.
  // An alert or the widget points at one item: open it in the panel on Needs you, not the triage queue (Dec 15).
  if (sp.item) redirect(`/needs?open=${encodeURIComponent(sp.item)}`);
  if (sp.triage !== undefined) redirect("/triage?one");

  const t = await loadToday();
  const { profile, brief, away, items, name, upNext, newer, timebox, score, agentDone, waitingRows } = t;
  const jar = await cookies();
  const seen = jar.get("bm_seen")?.value;
  const seenAt = Number(jar.get("bm_seen_at")?.value ?? 0);
  const fresh = !!brief && seen !== brief.id && Date.now() - new Date(brief.created_at).getTime() < 12 * 3600_000;
  const vapidKey = await vapidPublicKey();
  const n = items.length;
  const briefName = brief ? briefNameOf(brief.kind, brief.created_at) : "";
  const listen = brief ? listenLength(brief.spoken_text?.length, (brief.stats as unknown as { chapters?: unknown } | null)?.chapters) : null;

  if (away?.live) {
    // Reading: the newsletter you're on is the screen (app/read).
    if (away.session.mode === "focus") {
      const at = await (await import("@/lib/reading")).readingNow().catch(() => null);
      if (at) redirect(`/read/${at}`);
    }
    const until = away.session.planned_until;
    const untilLabel = untilLabelOf(away.session.mode, until);
    const m = away.session.mode;
    const left = until ? Math.round((new Date(until).getTime() - Date.now()) / 60000) : null;
    const { musicNow } = await import("@/lib/spotify");
    const { comingUp } = await import("@/lib/prep");
    const [working, picksAll, small, smallOn, running, call, music, coming, reading] = await Promise.all([
      getWorking(), m === "focus" ? focusPicks(left) : Promise.resolve([]),
      m === "away" || m === "offline" ? smallThings() : Promise.resolve([]), suggestSmallOn(), runningDispatches(),
      m === "focus" && until ? callAfter(new Date(until)) : Promise.resolve(null),
      musicNow(m),
      comingUp().catch(() => ({ meetings: [], prepNext: null })),
      import("@/lib/reading").then((r) => r.modeReading()).catch(() => null),
    ]);
    const { lastDone } = await import("@/lib/taskdone");
    const checked = m !== "vacation" ? await lastDone(new Date(away.session.started_at).toISOString()).catch(() => null) : null;
    const batch = await (await import("@/lib/awaybatch")).batchState(new Date(away.session.started_at).toISOString()).catch(() => ({ on: 0, done: 0, needs: 0 }));
    const cnow = await (await import("@/lib/claudenow")).claudeNow().catch(() => ({ needs: [], moving: [], done: 0 }));
    const isAway = m === "away" || m === "offline";
    const hands = m === "focus" || isAway ? await (await import("@/lib/taskhand")).taskHands().catch(() => ({})) : {};
    const done = new Set(working?.done ?? []);
    // A block with several tasks: they lead the list, in the order you picked them, so ‹ › steps through them.
    const blockNow = m === "focus" ? (await heldToday().catch(() => [])).find((h) => h.tasks.length > 1 && new Date(h.start).getTime() <= Date.now() && new Date(h.end).getTime() > Date.now()) : undefined;
    // No calendar block: the set you picked in this Focus (Paper Pa1Q) works the same way once it has two or more.
    const setTasks = blockNow?.tasks ?? ((working?.picked?.length ?? 0) > 1 ? working!.picked! : []);
    const setPicks = setTasks.map((t) => ({ key: t.key, title: t.title, why: null as string | null, source: t.source, url: t.url, minutes: t.minutes, marked: false }));
    // Marked in triage for the next focus (Paper Pb1U): they lead this focus (or follow the picks, per Settings › Focus).
    const marks = m === "focus" ? await (async () => {
      const nfl = await import("@/lib/nextfocus");
      const prefs = await nfl.loadFocusPrefs();
      const all = await nfl.marked().catch(() => []);
      if (!all.length && !(await nfl.doneMarksSince(new Date(away.session.started_at)).catch(() => [])).length) return { list: [] as { key: string; title: string; why: string | null; source: string | null; url: string | null; minutes: number; marked: boolean }[], first: true };
      const held = (await heldToday().catch(() => [])).find((h) => h.mode === "focus" && new Date(h.start).getTime() <= Date.now() + 5 * 60_000 && new Date(h.end).getTime() > Date.now());
      if (prefs.next === "calendar" && !held) return { list: [], first: true };
      const mine = nfl.marksFor(all, held?.start ?? new Date(away.session.started_at));
      // Done in this focus: they stay in the list, crossed off under Done (Paper Pa1Y, C).
      const doneNow = await nfl.doneMarksSince(new Date(away.session.started_at)).catch(() => []);
      for (const d of doneNow) done.add(`loop:${d.id}`);
      return { list: [...mine, ...doneNow].map((x) => ({ key: `loop:${x.id}`, title: x.title, why: "You marked it in triage." as string | null, source: x.source, url: x.url, minutes: x.minutes, marked: true })), first: prefs.order === "first" };
    })() : { list: [], first: true };
    const markKeys = new Set(marks.list.map((x) => x.key));
    const setOnly = setPicks.filter((p) => !markKeys.has(p.key));
    const blockPicks = (marks.first ? [...marks.list, ...setOnly] : [...setOnly, ...marks.list]);
    const inBlock = new Set(blockPicks.flatMap((p) => [p.key, p.title.toLowerCase()]));
    // Handed to someone (Kelsey has it, no reply owed by you yet): not yours to work on, so it leaves the list.
    const { handFor, withSomeoneElse } = await import("@/lib/taskhand");
    const mine = (p: { key: string; title: string }) => !withSomeoneElse(handFor(hands, p.key, p.title));
    const others = picksAll.filter((p) => !inBlock.has(p.key) && !inBlock.has(p.title.toLowerCase()) && mine(p));
    // "After my picks" with no set: your picks first, then what you marked.
    const picks = (!marks.first && !setOnly.length ? [...others, ...blockPicks] : [...blockPicks, ...others]).filter((p) => !done.has(p.key) && !done.has(p.title));
    const restAll = m === "focus" ? await todayRest([...blockPicks, ...picksAll], 200) : isAway ? await todayRest([], 200) : { rest: [], more: 0, source: null };
    // Away: a task Claude or someone else already has isn't yours to do right now.
    const free = (p: { key: string; title: string }) => { const h = handFor(hands, p.key, p.title); return !withSomeoneElse(h) && !(h?.kind === "claude" && h.tone !== "failed"); };
    const quick = small.filter(free);
    if (isAway) restAll.rest = restAll.rest.filter(free);
    const rest = { ...restAll, rest: restAll.rest.filter((p) => !done.has(p.key) && !done.has(p.title) && mine(p)) };
    // Goals (goals design, screens 5 and 7): a goal's next step sits with the rest of today, and every task shows the goal it moves.
    const gw = await import("@/lib/goalweek");
    const { listGoals } = await import("@/lib/goals");
    const allGoals = m === "vacation" ? [] : await listGoals().catch(() => []);
    const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Los_Angeles" }));
    const nightNow = hour >= 17 || hour < 6;
    const stepPicks = m === "focus" || (isAway && !nightNow) ? (await gw.nextSteps().catch(() => []))
      .filter((s) => !isEvenings(s.goal.name) && !done.has(s.key) && !picks.some((p) => p.key === s.key) && (m === "focus" || s.minutes <= 15))
      .map((s) => ({ key: s.key, title: s.step.title, why: null as string | null, source: null as string | null, url: null as string | null, minutes: s.minutes as number | null })) : [];
    if (m === "focus") rest.rest = [...stepPicks, ...rest.rest];
    else quick.unshift(...stepPicks.slice(0, 1));
    const tagged = async <T extends { key: string; title: string }>(list: T[]) => { const t = await gw.tagsFor(list, allGoals); return list.map((p, i) => ({ ...p, goal: t[i] ?? null })); };
    const blockTasks = setOnly.length + marks.list.length > 1 ? blockPicks : picks.slice(0, marks.list.length + 3);
    const [gPicks, gRest, gQuick, gBlock, gOwns, [gNow]] = await Promise.all([tagged(picks), tagged(rest.rest), tagged(quick), tagged(blockTasks), tagged((working?.owns ?? []).map((t) => ({ key: `own:${t}`, title: t }))),
      working?.title ? gw.tagsFor([working], allGoals) : Promise.resolve([null])]);
    const ideasFor = m === "focus" ? await (await import("@/lib/ideas")).listIdeas().catch(() => []) : [];
    const focusGoals = m === "focus" && allGoals.length ? {
      all: (await gw.goalTags().catch(() => [])).map((g) => ({ ...g, draft: allGoals.find((x) => x.id === g.id)?.draft?.url ?? null })),
      owns: Object.fromEntries(gOwns.map((o) => [o.title, o.goal])), ideas: ideasFor,
    } : null;
    const evenings = isAway && nightNow && allGoals.some((g) => g.status === "confirmed" && !g.pausedAt && isEvenings(g.name)) ? await gw.eveningsFree().catch(() => null) : null;
    // A goal's step you just checked off: same line and Undo as any other task.
    const lastKey = working?.done?.at(-1);
    const stepHit = !checked && lastKey?.startsWith("goal:") ? await gw.stepByKey(lastKey).catch(() => null) : null;
    const checkedNow = stepHit?.step.done_at ? { title: stepHit.step.title, source: "goal", id: lastKey!, at: stepHit.step.done_at, state: "local" as const } : checked;
    // End focus ▾ (Pa1E E): what "Claude keeps going" would mean right now.
    const keep = m === "focus" ? await (await import("@/lib/leave")).keepGoingOffer(working).catch(() => null) : null;
    return (
      <Guard worth={catchUpWorth(away) || batch.done + batch.needs > 0 || cnow.needs.some((x) => x.kind !== "ready")} reading={reading} keep={keep} place={m === "focus" && working?.title && !working.none ? working.title : null} mode={away.session.mode} startedAt={new Date(away.session.started_at).toISOString()} until={until ? new Date(until).toISOString() : null}
        untilLabel={untilLabel} watched={away.watched} interrupts={away.interrupts} held={away.held}
        picks={gPicks} working={working?.title || working?.none ? { ...working, goalTag: gNow } : null} small={smallOn ? gQuick : []} quick={gQuick} evening={nightNow} goals={focusGoals} evenings={evenings ? `${cap(num(evenings.free))} ${evenings.free === 1 ? "evening" : "evenings"} free this week.` : null}
        claudeOn={running.length} claudeDone={batch.done} claudeStuck={batch.needs} cnow={cnow} music={music} meetings={coming.meetings} prepNext={m === "focus" ? coming.prepNext : null} rest={{ ...rest, rest: gRest }} block={setOnly.length + marks.list.length > 1 || (marks.list.length && picks.length > 1) ? { tasks: gBlock, done: [...done], id: blockNow?.id ?? null } : null} owns={working?.owns ?? []} checked={checkedNow} hands={hands} prep={call ? Math.round((call.start.getTime() - new Date(until!).getTime()) / 60000) : null}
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
  // Left mid-Focus and came back with time left (Pa1E F): pick up where you were, before the brief.
  const resume = await (await import("@/lib/leave")).resumeOffer().catch(() => null);
  if (resume) {
    const { ResumeCard } = await import("./resume");
    return (
      <main className="shell home2">
        <Nav on="today" profile={profile} score={score} counts={{ needs: n, waiting: waitingRows.length, next: null }} />
        <ResumeCard r={resume} />
      </main>
    );
  }
  // Coming back from a focus or away block (scheduled or not) opens straight into the latest brief.
  // Opening it marks it read, so the next visit to home is calm again.
  if (back && brief) redirect("/brief?back");
  const newNeeds = back ? away.needs.length : 0;

  // Turn on a block that has just started (home refreshes every minute while open).
  const began = await startDueBlock().catch(() => null);
  if (began && allReading(began.tasks)) redirect("/"); // a reading block opens its first newsletter
  const day = await calendarDay().catch(() => null);
  const now = Date.now();
  const rest = (day?.rows ?? []).filter((r) => r.end > now);
  const nextMeeting = rest.find((r) => r.kind === "meeting" && r.start > now && !r.free);
  // Your list for Block it (Pa17): the best fits first, then the rest of today's plan in your task tool.
  const wantsList = rest.some((r) => r.kind === "suggest" || r.kind === "block") || !!day?.shape?.current;
  const listPicks = wantsList ? await focusPicks(null).catch(() => []) : [];
  const listRest = wantsList ? await todayRest(listPicks, 80).catch(() => ({ rest: [], more: 0, source: null })) : { rest: [], more: 0, source: null };
  const toTask = (p: (typeof listPicks)[number], pick: boolean): ListTask => ({ key: p.key, title: p.title, minutes: p.minutes ?? null, url: p.url, source: p.source, project: p.project ?? null, rolled: p.rolled ?? null, pick });
  const th = await import("@/lib/taskhand");
  const hands = listPicks.length + listRest.rest.length ? await th.taskHands().catch(() => ({})) : {};
  // A task someone else has (and owes nothing back to you yet) isn't one to block time for.
  const mineNow = (p: { key: string; title: string }) => !th.withSomeoneElse(th.handFor(hands, p.key, p.title));
  // Newsletters you picked can go in a block too (lib/reading.ts).
  const readTasks: ListTask[] = wantsList ? await import("@/lib/reading").then(async (m) => (await m.upNext()).map(m.readTask)).catch(() => []) : [];
  const listTasks: ListTask[] = [...readTasks, ...listPicks.filter(mineNow).map((p) => toTask(p, true)), ...listRest.rest.filter(mineNow).map((p) => toTask(p, false))];
  // Tasks with no day come back when there's a gap and today isn't already full of its own.
  const nToday = listTasks.filter((x) => x.key.startsWith("task:")).length;
  const noDay = wantsList && nToday < 6 ? await import("@/lib/tasks").then((m) => m.noDay(null, 8)).catch(() => []) : [];
  const noDayTasks: ListTask[] = noDay.map((x) => ({ key: `task:${x.id}`, title: x.title, minutes: x.minutes, url: x.url ?? x.page_url, source: null, project: x.area, noDay: true }));
  const { taskNews } = await import("@/lib/tasks");
  const news = await taskNews().catch(() => ({ moved: null, stuck: null, spread: null }));
  const over = jar.get("bm_spread")?.value === new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }) ? null
    : await import("@/lib/spread").then((m) => m.overfull()).catch(() => null);
  // Sort them now, so the panel opens filled in.
  if (over) after(() => import("@/lib/spread").then((m) => m.warm()).catch(() => undefined));
  const fromSrc = listRest.source ?? listPicks.find((p) => p.key.startsWith("task:"))?.source ?? null;
  const listFrom: ListFrom | null = listTasks.length ? { n: listTasks.filter((p) => p.key.startsWith("task:")).length + listRest.more, source: fromSrc, href: null } : null;

  // The one next step, chosen for right now (Kevin: "this should be contextual"): prep for a call that's
  // close, a brief you haven't heard, the top thing to focus on, the rest of what needs you, or protect time.
  const rank = (i: (typeof items)[number]) => (focusRank(i.context) ?? 9) * 10 + (i.urgency === "now" ? 0 : i.urgency === "today" ? 1 : 2);
  const top = [...items].sort((a, b) => rank(a) - rank(b))[0];
  const { preps: loadPreps, prepAt } = await import("@/lib/prep");
  const todayPreps = await loadPreps(new Date(now - 2 * 3600_000), new Date(now + 36 * 3600_000));
  const meetingPrep = (r: DayRow) => (r.kind === "meeting" ? prepAt(todayPreps, r.start, r.title) : null);
  const prepCard = todayPreps.find((p) => !p.nothing_new && new Date(p.start_at).getTime() > now && new Date(p.start_at).getTime() - now < 90 * 60_000) ?? null;
  const prepSoon = upNext?.context?.meeting?.start && new Date(upNext.context.meeting.start).getTime() - now < 90 * 60_000 ? upNext : null;
  const free = day?.shape?.current ?? null;
  const nowSuggest = rest.find((r): r is Extract<DayRow, { kind: "suggest" }> => r.kind === "suggest" && r.start <= now + 600_000);
  // Your week, looking back (Pa14 B): ready once Brief Me notices the week winding down. No schedule, no ping.
  const { ensureLookback, latestLookback, listenMinutes } = await import("@/lib/lookback");
  await ensureLookback().catch(() => null);
  const lookback = await latestLookback().catch(() => null);
  const lookCard = lookback && !lookback.seen_at && lookback.created_at && now - new Date(lookback.created_at).getTime() < 3 * 86_400_000 ? lookback : null;
  type Next = { eyebrow: string; title: string; detail: string; href: string; cta: string };
  const next: Next | null = prepCard
    ? { eyebrow: `Next · ${clock(prepCard.start_at)}`, title: `Prep for ${prepCard.title}`, detail: (prepCard.brief.about ?? "").split(/(?<=[.!?])\s/)[0] || "Prep is ready.", href: `/?prep=${prepCard.id}`, cta: "Open prep" }
    : prepSoon
    ? { eyebrow: `Next · ${clock(prepSoon.context!.meeting!.start!)}`, title: `Prep for ${prepSoon.context?.meeting?.title ?? prepSoon.title}`, detail: prepSoon.context?.meeting?.prep ?? prepSoon.why ?? "A few minutes now saves the call.", href: `/triage?item=${prepSoon.id}`, cta: "Open prep" }
    : lookCard
    ? { eyebrow: `Your week · ${lookCard.data.range}`, title: lookCard.headline, detail: `Your week, looking back. Listen · ${listenMinutes(lookCard.spoken_text)} min, or read it.`, href: "/week", cta: "Look back" }
    : fresh && (!back || newer.length > 0)
      ? { eyebrow: `${briefName} · ${clock(brief!.created_at)}`, title: n ? `${plural(n, "thing needs", "things need")} you` : "Nothing urgent came in", detail: n ? `Start here. ${listen ?? ""}`.trim() : `The rest is handled. ${listen ?? ""}`.trim(), href: "/brief", cta: "Listen" }
      : top
        ? { eyebrow: focusRank(top.context) !== null ? "Where to focus" : top.urgency === "now" ? "Needs you now" : "Next up", title: top.title, detail: (top.context?.focus?.why ?? top.why ?? "").split(/(?<=[.!?])\s/)[0] || `${plural(n, "thing")} in Needs you.`, href: `/triage?item=${top.id}`, cta: "Open it" }
        : null;

  // Goals on home (goals design, screen 3): each row of today names the goal it moves, and a theme gives its goal first pick.
  const gw = await import("@/lib/goalweek");
  const goals = await (await import("@/lib/goals")).listGoals().catch(() => []);
  const themes = await import("@/lib/themes");
  const theme = await themes.themeToday().catch(() => null);
  const themeGoal = themes.goalOfTheme(theme, goals);
  const restTags = goals.length ? await gw.tagsFor(rest.map((r) => (r.kind === "block" ? { key: r.held.tasks[0]?.key ?? null, title: r.held.tasks[0]?.title ?? r.held.title ?? "" } : { key: null, title: r.kind === "meeting" ? [r.title, ...r.people].join(" ") : "" })), goals).catch(() => []) : [];
  const themeLine = theme && !back ? ` ${new Date(now).toLocaleDateString("en-US", { weekday: "long", timeZone: "America/Los_Angeles" })} is for ${theme.name}.` : "";

  const homeClaude = await (await import("@/lib/claudenow")).claudeNow().catch(() => null);

  // Ideas for right now (Paper Pa1I, Pa2E): two or three, each with why and one button. Replaces the single card.
  const { startPoints, freeLine } = await import("@/lib/starthere");
  const freeEnd = free ? free.end : null;
  const [{ focus: fdef }, startPicks] = await Promise.all([
    (await import("@/lib/modes")).smartDefault(new Date(now)),
    focusPicks(freeEnd ? Math.round((freeEnd - now) / 60_000) : null).catch(() => []),
  ]);
  const meet = nextMeeting ? { start: nextMeeting.start, title: nextMeeting.kind === "meeting" ? nextMeeting.title : "" } : null;
  // Notes from Focus and Away (Paper Pb1K): the ones whose time has come lead Start here, timed ones sit in Rest of today.
  const { openNotes, splitNotes } = await import("@/lib/notes");
  const { due: dueNotes, later: laterNotes } = splitNotes(await openNotes().catch(() => []), now);
  // Marked in triage for the next focus (Paper Pb1U, E): the next focus row lists them, or with none planned, Start here offers one.
  const nfl = await import("@/lib/nextfocus");
  const [allMarks, fprefs] = await Promise.all([nfl.marked().catch(() => []), nfl.loadFocusPrefs().catch(() => nfl.FOCUS_PREFS)]);
  const nextFocusRow = rest.find((r) => r.kind === "block" && r.held.mode === "focus" && !allReading(r.held.tasks));
  const rowMarks = nextFocusRow ? nfl.marksFor(allMarks, new Date(nextFocusRow.start)) : [];
  const markMin = allMarks.reduce((n, x) => n + x.minutes, 0);
  const openStretch = rest.find((r) => r.kind === "suggest" && r.s.mode === "focus" && r.end - Math.max(r.start, now) >= 20 * 60_000);
  const markedIn = !nextFocusRow && allMarks.length && fprefs.none === "suggest" ? {
    n: allMarks.length, minutes: markMin, titles: allMarks.map((x) => x.title),
    first: { id: allMarks[0].id, title: allMarks[0].title, source: allMarks[0].source, url: allMarks[0].url },
    slot: openStretch ? { start: Math.max(Math.ceil(openStretch.start / 300_000) * 300_000, Math.ceil(now / 300_000) * 300_000), end: Math.min(openStretch.end, Math.max(Math.ceil(openStretch.start / 300_000) * 300_000, Math.ceil(now / 300_000) * 300_000) + Math.max(30, Math.ceil(markMin / 5) * 5) * 60_000) } : null,
  } : null;
  const ideas = await startPoints({
    more: [...listTasks.filter((t) => t.key.startsWith("task:") || t.key.startsWith("loop:")).map((t) => ({ ...t, why: null as string | null })), ...(freeEnd ? noDayTasks.filter((t) => (t.minutes ?? 30) * 60_000 <= freeEnd - now).slice(0, 3).map((t) => ({ ...t, why: "No day yet, and it fits" })) : [])],
    held: rest.flatMap((r) => (r.kind === "block" ? r.held.tasks.map((t) => t.key) : [])),
    marked: markedIn,
    themeGoal: themeGoal?.id ?? null,
    notes: dueNotes,
    now, freeUntil: freeEnd, nextMeeting: meet, preps: todayPreps, claude: homeClaude, picks: startPicks, focusUntil: fdef.until,
    // The brief already has its Listen pill under the greeting, so it isn't a starting point too.
    brief: null,
    week: lookCard ? { range: lookCard.data.range, headline: lookCard.headline, minutes: listenMinutes(lookCard.spoken_text) } : null,
  }).catch((e) => { console.error("start here", e); return { points: [], pool: [] }; });
  const points = ideas.points;
  // Times an idea can move to: now (when there is room before the next call) and the open stretches ahead.
  const times = {
    now: fdef.until.getTime() - now >= 15 * 60_000 ? fdef.until.getTime() : null,
    slots: rest.flatMap((r) => (r.kind === "suggest" && r.s.mode === "focus" ? [{ start: r.start, end: r.end }] : [])),
  };
  // "After my calls": the first free stretch once the next run of meetings is over.
  const afterCalls = nextMeeting ? rest.find((r) => r.kind === "suggest" && r.start > nextMeeting.start) : undefined;
  const later = afterCalls
    ? { label: "After my calls", sub: `Comes back at ${hmFull(afterCalls.start)}`, at: new Date(afterCalls.start).toISOString() }
    : { label: "Later today", sub: "Comes back in 3 hours", at: null };
  return (
    <main className="shell home2">
      <Nav on="today" profile={profile} score={score} counts={{ needs: n, waiting: waitingRows.length, next: nextMeeting ? listTime(nextMeeting.start) : null }} />
      <div className="calmhome">
        <span className="live" />
        <h1>Good {partOfDay()}, {name}</h1>
        {over && !back && !timebox && !n ? (themeLine ? <p className="sub">{themeLine.trim()}</p> : null) : <p className="sub">{back ? `Welcome back. ${receiptLead(away, n - newNeeds)}` : timebox ? `You're in your ${timebox.title} block until ${fmtTime(timebox.end)}.` : n ? `${plural(n, "thing needs", "things need")} you. Everything else is handled.` : "You're caught up. I'll hold anything that can wait."}{themeLine}</p>}
        {over ? <SpreadLine {...over} /> : null}
        {brief ? (
          <div className="h2-meta">
            <Link className={`h2-listen${fresh ? " new" : ""}`} href="/brief"><span className="pl"><Icon name="play" size={11} /></span>{briefName}{listen ? <span className="m"> · {listen}</span> : null}</Link>
          </div>
        ) : null}
        {back ? <AwayLine r={away} briefAt={brief?.created_at ?? null} newSinceBrief={newer.length} agentDone={agentDone} /> : null}
        {homeClaude ? <ClaudeInPlace now={homeClaude} where="home" /> : null}

        <TaskNewsLines news={news} />

        {/* A few ideas, or else the one next step: the only dark card on the page. */}
        {points.length ? <StartHere points={points} pool={ideas.pool} times={times} free={freeLine(now, freeEnd, meet)} later={later}
          away={jar.get(IDEAS_COOKIE)?.value === "away"} awayFor={freeEnd ? Math.max(30 * 60, Math.round((freeEnd - now) / 1000)) : 3 * 3600} /> : next ? (
          <Link className="h2-next" href={next.href}>
            <span className="e">{next.eyebrow}</span>
            <span className="t">{next.title}</span>
            {next.detail ? <span className="d">{next.detail}</span> : null}
            <span className="cta">{next.cta} →</span>
          </Link>
        ) : free && free.end - now >= 30 * 60_000 ? (
          <div className="h2-next">
            <span className="e">Open until {hm(free.end)}</span>
            <span className="t">Nothing needs you. Protect this stretch?</span>
            <span className="d">I&apos;ll hold everything that can wait.</span>
            <BlockMenu slot={{ start: Math.ceil(now / 300_000) * 300_000, end: nowSuggest?.end ?? free.end, mode: "focus" }} tasks={listTasks} from={listFrom} canWrite={!!day?.canWrite} label="Block it" hands={hands} />
          </div>
        ) : (
          <form action={setMode} className="rec-form">
            <input type="hidden" name="mode" value="focus" /><input type="hidden" name="minutes" value="60" />
            <button type="submit" className="h2-next">
              <span className="e">Clear ahead</span>
              <span className="t">Focus until {fmtTime(new Date(now + 3600_000))}</span>
              <span className="d">I&apos;ll hold everything that can wait.</span>
              <span className="cta">Start →</span>
            </button>
          </form>
        )}

        {rest.length || laterNotes.length ? (
          <section className="h2-rest" aria-label="Rest of today">
            <div className="lg-h"><span>Rest of today</span><Link className="lg-r" href="/calendar">Calendar ›</Link></div>
            <ul>
              {rest.map((r, i) => <Fragment key={`f-${r.kind}-${r.start}`}>{laterNotes.filter((x) => x.when!.getTime() <= r.start && (i === 0 || x.when!.getTime() > rest[i - 1].start)).map((x) => <NoteRow key={x.id} n={x} />)}{r.kind === "block" ? (
                <HeldRow key={`block-${r.held.id}`} time={listTime(r.start)} canWrite={!!day?.canWrite} tasks={listTasks} from={listFrom}
                  roomEnd={rest.slice(i + 1).find((x) => x.kind !== "suggest" && !(x.kind === "meeting" && x.free))?.start ?? r.end}
                  goal={restTags[i] ?? null} on={false} marked={r === nextFocusRow ? rowMarks.map((x) => ({ id: x.id, title: x.title, minutes: x.minutes })) : undefined} picks={fprefs.order === "after" ? "after" : "first"} h={{ id: r.held.id, mode: r.held.mode, start: r.start, end: r.end, title: r.held.title, tasks: r.held.tasks.map((t) => ({ key: t.key, title: t.title, minutes: t.minutes })) }} />
              ) : (
                <li key={`${r.kind}-${r.start}`} className={`h2-r k-${r.kind}${r.kind === "suggest" ? ` m-${r.s.mode}-s` : ""}${r.kind === "meeting" && r.free ? " is-free" : ""}`} data-ev={r.kind === "meeting" ? evKey(r) : undefined}>
                  <span className="tm">{listTime(r.start)}</span>
                  <span className="ty"><Icon name={r.kind === "meeting" ? "calendar" : "free"} size={14} /></span>
                  {r.kind === "meeting" ? (
                    <Link className="tx ev-open" href={`/?ev=${encodeURIComponent(evKey(r))}`} scroll={false}><b>{r.title}</b>{r.free ? <span className="n"> · doesn&apos;t block you</span> : r.people.length ? <span className="n"> · with {r.people.slice(0, 3).join(", ")}</span> : null}{(() => { const pp = meetingPrep(r); return pp && !pp.nothing_new && !r.free ? <span className="h2-prep"> · Prep ready</span> : null; })()}</Link>
                  ) : (
                    <span className="tx"><b>{r.s.title}</b>{rest.slice(0, i).some((x) => x.kind === "suggest" && x.s.detail === r.s.detail) ? null : <span className="n"> · {r.s.detail}</span>}</span>
                  )}
                  {restTags[i] && r.kind === "meeting" ? <GoalMark {...restTags[i]} className="h2-goal" /> : null}
                  {r.kind === "suggest" ? <span className="dur sg-dur">{dur(r.start, r.end)}</span> : null}
                  {r.kind === "suggest" ? <BlockMenu compact slot={{ start: r.start, end: r.end, mode: r.s.mode, options: r.s.options }} tasks={r.s.mode === "focus" ? [...listTasks, ...noDayTasks] : []} from={listFrom} canWrite={!!day?.canWrite} hands={hands} /> : <span className="dur">{dur(r.start, r.end)}</span>}
                  {r.kind === "suggest" ? <span className="h2-sp" aria-hidden /> : null}
                  {r.kind === "meeting" ? <EventMenu title={r.title} start={r.start} free={!!r.free} every={false} /> : null}
                </li>
              )}</Fragment>)}
              {laterNotes.filter((x) => !rest.length || x.when!.getTime() > rest[rest.length - 1].start).map((x) => <NoteRow key={x.id} n={x} />)}
            </ul>
            <HiddenLine hidden={(day?.hidden ?? []).filter((x) => x.start > now - 3 * 3600_000)} />
            {day?.tomorrowLine && !day.shape ? <p className="h2-tom">{day.tomorrowLine}</p> : null}
          </section>
        ) : day?.tomorrowLine ? <p className="h2-tom">{day.tomorrowLine}</p> : null}
      </div>
      <ModeDock placeholder="Ask, or tell me something to remember…" suggestions={["What should I focus on?", "Catch me up now", "What changed since this morning?"]}
        triage={n ? { total: n } : null} />
      {vapidKey ? <div style={{ marginTop: 16, marginBottom: 96 }}><Alerts compact vapidKey={vapidKey} /></div> : null}
      <Suspense fallback={null}><PrepFromQuery preps={todayPreps} /></Suspense>
      <Suspense fallback={null}><BlockFromQuery blocks={panelBlocks(rest, null)} shared={{ done: [], heldSoFar: null, hands, tasks: listTasks, from: listFrom, canWrite: !!day?.canWrite }} /></Suspense>
      <Suspense fallback={null}><EventFromQuery preps={todayPreps} events={rest.flatMap((r) => (r.kind === "meeting" ? [{ key: evKey(r), title: r.title, start: r.start, end: r.end, location: r.location, people: r.people, detail: r.detail }] : []))} /></Suspense>
    </main>
  );
}

/** A note you set for later today, in Rest of today (Paper Pb1K F). */
function NoteRow({ n }: { n: import("@/lib/notes").Noted }) {
  const VIA: Record<string, string> = { focus: "Focus", away: "Away", offline: "Away" };
  const before = n.line?.match(/before (?:your )?(.+?)\.?$/i)?.[1];
  return (
    <li className="h2-r k-note">
      <span className="tm">{listTime(n.when!.getTime())}</span>
      <span className="ty"><Icon name="pin" size={14} /></span>
      <span className="tx"><b>{n.title}</b><span className="n"> · you noted it{VIA[n.via] ? ` in ${VIA[n.via]}` : ""}{before ? `, before ${before}` : ""}</span></span>
      <span className="dur">noted</span>
    </li>
  );
}
