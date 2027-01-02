import { allReading } from "@/lib/readkey";
import Link from "next/link";
import { Nav } from "../nav";
import { BlockMenu } from "../blockmenu";
import { Icon } from "../icons";
import { UnblockButton } from "../unblock";
import { calendarDay, calendarWeek, dayStart, ymdOf, startDueBlock, type DayRow, type WeekDay } from "@/lib/blocks";
import { clock, hmFull } from "@/lib/day";
import { loadToday, plural } from "@/lib/today";
import { preps as loadPreps, prepAt } from "@/lib/prep";
import { Suspense } from "react";
import { PrepFromQuery } from "../prep";
import { EventFromQuery, type PanelEvent } from "../eventpanel";
import { evKey } from "@/lib/evkey";
import { BlockFromQuery, type BlockShared } from "../blockpanel";
import { panelBlocks } from "@/lib/blockpanel";
import { ThemeChip, ThemeSuggest } from "../themechip";
import type { ListTask } from "../blockmenu";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const hour = (ms: number) => Number(new Date(ms).toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
const dur = (s: number, e: number) => { const m = Math.round((e - s) / 60_000); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`; };
const time = (ms: number) => clock(ms);

/**
 * Calendar (Paper D, Dec 10): today as one list in the same rows as Needs you. Meetings show whether prep is
 * ready; open stretches come with a suggested Focus or Away block you can hold in one tap ("Block it ▾"), which
 * puts a busy event on the calendar and starts the mode by itself.
 */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ d?: string; view?: string }> }) {
  const sp = await searchParams;
  await startDueBlock().catch(() => null);
  const now0 = Date.now();
  const todayYmd = ymdOf(now0);
  const sel = sp.d && /^\d{4}-\d{2}-\d{2}$/.test(sp.d) ? sp.d : todayYmd;
  const week = sp.view === "week";
  const selStart = dayStart(sel).getTime();
  const [t, day, mp, wk] = await Promise.all([
    loadToday(),
    week ? null : calendarDay(new Date(), sel),
    loadPreps(new Date(Math.min(now0, selStart) - 18 * 3600_000), new Date(Math.max(now0, selStart) + (week ? 8 : 2) * 86_400_000)),
    week ? calendarWeek(new Date(), sel) : null,
  ]);
  const { profile, score, items, waitingRows, ahead } = t;
  const now = Date.now();
  const nextToday = day?.isToday ? day.rows.find((r) => r.kind === "meeting" && !r.free && r.start > now) : null;
  const counts = { needs: items.length, waiting: waitingRows.length, next: nextToday ? clock(nextToday.start) : null };
  // The block panel (Pa18 E–G): your list for "+ Add from your list", what you've ticked off, what's held so far.
  const blockRows = day ? day.rows.filter((r) => r.kind === "block") : [];
  const blockShared: BlockShared = { done: [], heldSoFar: null, hands: {}, tasks: [], from: null, canWrite: !!day?.canWrite };
  if (blockRows.length) {
    const { focusPicks, todayRest, getWorking } = await import("@/lib/modes");
    const picks = day!.isToday ? await focusPicks(null).catch(() => []) : [];
    const restL = day!.isToday ? await todayRest(picks, 80).catch(() => ({ rest: [], more: 0, source: null })) : { rest: [], more: 0, source: null };
    const toTask = (p: (typeof picks)[number], pick: boolean): ListTask => ({ key: p.key, title: p.title, minutes: p.minutes ?? null, url: p.url, source: p.source, project: p.project ?? null, rolled: p.rolled ?? null, pick });
    blockShared.tasks = [...picks.map((p) => toTask(p, true)), ...restL.rest.map((p) => toTask(p, false))];
    blockShared.from = blockShared.tasks.length ? { n: picks.filter((p) => p.key.startsWith("task:")).length + restL.rest.length + restL.more, source: restL.source ?? picks.find((p) => p.key.startsWith("task:"))?.source ?? null, href: null } : null;
    blockShared.hands = await (await import("@/lib/taskhand")).taskHands().catch(() => ({}));
    const live = blockRows.some((r) => r.start <= now && r.end > now);
    if (live) {
      const w = await getWorking().catch(() => null);
      blockShared.done = (w?.done ?? []).map((x: string) => x.toLowerCase().startsWith("task:") ? x : x.toLowerCase());
      const a = t.away?.live ? t.away : null;
      if (a) blockShared.heldSoFar = a.watched || a.held ? `${plural(a.watched, "new message")} came in, ${a.held ? `${a.held} worth a look later` : "none worth a look"}. Nothing that couldn't wait reached you.` : null;
    }
  }
  const blkHref = (id: string) => { const b = q(sel); return `${b}${b.includes("?") ? "&" : "?"}blk=${encodeURIComponent(id)}`; };
  const shift = (n: number) => ymdOf(dayStart(sel, n).getTime() + 12 * 3600_000);
  const q = (d: string, w = week) => { const p = new URLSearchParams(); if (d !== todayYmd) p.set("d", d); if (w) p.set("view", "week"); const s = p.toString(); return `/calendar${s ? `?${s}` : ""}`; };
  const step = week ? 7 : 1;
  const evHref = (r: { start: number; detail?: PanelEvent["detail"] }) => { const b = q(sel); return `${b}${b.includes("?") ? "&" : "?"}ev=${encodeURIComponent(evKey(r))}`; };
  const toPanel = (r: { start: number; end: number; title: string; people: string[]; location: string | null; detail?: PanelEvent["detail"] }): PanelEvent => ({ key: evKey(r), title: r.title, start: r.start, end: r.end, location: r.location, people: r.people, detail: r.detail });
  const onToday = week ? !!wk?.days.some((d) => d.ymd === todayYmd) : sel === todayYmd;
  const dateLabel = (ymd: string, opts: Intl.DateTimeFormatOptions) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
  const controls = (
    <div className="cal-ctl">
      <div className="cal-seg" role="tablist">
        <Link href={q(sel, false)} className={week ? "" : "on"} role="tab" aria-selected={!week}>Day</Link>
        <Link href={q(sel, true)} className={week ? "on" : ""} role="tab" aria-selected={week}>Week</Link>
      </div>
      <div className="cal-step">
        <Link href={q(shift(-step))} data-k="cal-prev" aria-label={week ? "Previous week" : "Previous day"} title={week ? "Previous week" : "Previous day"}>‹</Link>
        <Link href={q(todayYmd)} data-k="cal-today" className={`cal-today${onToday ? " dim" : ""}`}>Today</Link>
        <Link href={q(shift(step))} data-k="cal-next" aria-label={week ? "Next week" : "Next day"} title={week ? "Next week" : "Next day"}>›</Link>
      </div>
    </div>
  );

  if (week && wk) {
    const sunday = wk.days[6].ymd;
    const title = `${dateLabel(wk.monday, { month: "short", day: "numeric" })} – ${dateLabel(sunday, wk.monday.slice(5, 7) === sunday.slice(5, 7) ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
    // Theme days (goals design, screen 11): an all-day "Theme: …" on your own calendar says what a day is for.
    const themesLib = await import("@/lib/themes");
    const goals = await (await import("@/lib/goals")).listGoals().catch(() => []);
    const { goalTags } = await import("@/lib/goalweek");
    const themes = await themesLib.themesBetween(wk.monday, sunday).catch(() => new Map());
    const [gtags, writers, suggest] = await Promise.all([
      goals.length ? goalTags().catch(() => []) : [], import("@/lib/blocks").then((m) => m.calendarWriters()).catch(() => []),
      themesLib.themeIdea(wk.monday, themes).catch(() => null),
    ]);
    const total = wk.days.reduce((a, d) => a + d.meetings.length, 0);
    const wrow = (d: WeekDay) => [
      ...d.meetings.map((m) => {
        const at = m.start;
        const mprep = prepAt(mp, m.start, m.title);
        const ready = mprep && !mprep.nothing_new;
        return { at, el: (
          <li key={`m-${m.start}-${m.title}`} className={`lr wide${m.past ? " dim" : ""}${m.free ? " cal-shown" : ""}`} data-ev={evKey(m)}>
            <div className="lr-main">
              <span className="lr-when">{time(m.start)}</span>
              <Link className="lr-t ev-open" href={evHref(m)} scroll={false}><span className="lr-text"><b>{m.title}</b>{m.people.length ? <><span className="lr-dash"> — </span><span className="lr-subj">with {m.people.slice(0, 3).join(", ")}</span></> : null}</span></Link>
              <span className="lr-acts">{mprep ? <Link className="lr-btn" href={evHref(m)} scroll={false} title="Open prep" aria-label="Open prep"><Icon name="doc" size={13} /></Link> : <span className="lr-btn ghost" aria-hidden />}<span className="lr-btn ghost" aria-hidden /></span>
              <span className={`lr-pill${m.past ? " none" : ready ? " t-teal" : mprep ? " t-grey" : " none"}`}>{m.past ? "" : ready ? "Prep ready" : mprep ? "Nothing new" : ""}</span>
              <span className="lr-time">{dur(m.start, m.end)}</span>
            </div>
          </li>
        ) };
      }),
      ...d.held.map((h) => ({ at: new Date(h.start).getTime(), el: (
        <li key={`b-${h.id}`} className="lr wide held">
          <div className="lr-main">
            <span className="lr-when">{time(new Date(h.start).getTime())}</span>
            <Link className="lr-t ev-open" href={(() => { const b = q(d.ymd, false); return `${b}${b.includes("?") ? "&" : "?"}blk=${encodeURIComponent(h.id)}`; })()}><span className="lr-text"><b>{h.mode === "focus" && allReading(h.tasks) ? "Reading" : h.mode === "focus" ? (h.tasks.length > 1 ? `Focus, ${h.tasks.length} tasks` : `Focus${h.title ? `: ${h.title}` : ""}`) : "Away, off your phone"}</b><span className="lr-dash"> — </span><span className="lr-subj">starts by itself</span></span></Link>
            <span className="lr-acts"><UnblockButton id={h.id} /><span className="lr-btn ghost" aria-hidden /></span>
            <span className="lr-pill t-teal">{h.mode === "focus" ? "Auto focus" : "Auto away"}</span>
            <span className="lr-time">{dur(new Date(h.start).getTime(), new Date(h.end).getTime())}</span>
          </div>
        </li>
      ) })),
    ].sort((a, b) => a.at - b.at).map((x) => x.el);
    return (
      <main className="shell listpage calpage">
        <Nav on="calendar" profile={profile} score={score} counts={counts} />
        <header className="lp-head">
          <div>
            <h1>{title}</h1>
            <p className="sub">{wk.connected ? (total ? `${plural(total, "event")} this week` : "Nothing on your calendar this week") : "Connect Google Calendar in Settings to see your week here."}</p>
          </div>
          {controls}
        </header>
        {wk.days.map((d) => {
          const rows = wrow(d);
          const weekend = [5, 6].includes(wk.days.indexOf(d));
          const theme = themes.get(d.ymd) ?? null;
          const canTheme = writers.length > 0 && d.ymd >= todayYmd;
          if (weekend && !rows.length && !theme && !canTheme) return null;
          const chip = (<ThemeChip day={d.ymd} label={dateLabel(d.ymd, { weekday: "long" })} theme={theme ? { name: theme.name, recurring: theme.recurring } : null}
                tone={gtags.find((g) => g.id === themesLib.goalOfTheme(theme, goals)?.id)?.tone ?? null} goals={gtags.map(({ id, name, tone }) => ({ id, name, tone }))} canWrite={canTheme} />);
          return (
            <section key={d.ymd} className={`lg cal-wd${d.ymd === todayYmd ? " is-today" : ""}${d.ymd < todayYmd ? " past" : ""}`}>
              <div className="lg-h">
                <span className="tc-day"><Link href={q(d.ymd, false)}>{d.ymd === todayYmd ? "Today · " : ""}{dateLabel(d.ymd, { weekday: "short", month: "short", day: "numeric" })}</Link>{theme ? null : chip}</span>
                <span>{[d.meetings.length ? plural(d.meetings.length, "event") : "Nothing on", d.ymd >= todayYmd && d.openMin >= 30 && !weekend ? `${dur(0, d.openMin * 60_000)} open` : null].filter(Boolean).join(" · ")}</span>
              </div>
              {theme ? chip : null}
              {rows.length ? <ul className="lg-list">{rows}</ul> : null}
            </section>
          );
        })}
        <Suspense fallback={null}><PrepFromQuery preps={mp} /></Suspense>
        <Suspense fallback={null}><EventFromQuery events={wk.days.flatMap((d) => d.meetings.map(toPanel))} preps={mp} /></Suspense>
        {suggest ? <ThemeSuggest idea={suggest} /> : null}
        <p className="lp-foot">Pick a day to see its open stretches and block time.</p>
      </main>
    );
  }
  if (!day) return null;
  const prepFor = (start: number) => ahead.find((i) => i.context?.ahead === "meeting" && i.context.meeting?.start && Math.abs(new Date(i.context.meeting.start).getTime() - start) < 60_000);
  const meetingsAll = day.rows.filter((r) => r.kind === "meeting" && !r.free).length;
  const left = day.rows.filter((r) => r.kind === "meeting" && !r.past && !r.free).length;
  const openMin = day.shape?.freeMin ?? 0;
  const sugg = day.rows.filter((r) => r.kind === "suggest").length;
  const groups: [string, DayRow[]][] = [
    [day.isToday ? "This morning" : "Morning", day.rows.filter((r) => hour(r.start) < 12)],
    [day.isToday ? "This afternoon" : "Afternoon", day.rows.filter((r) => hour(r.start) >= 12 && hour(r.start) < 17)],
    [day.isToday ? "Tonight" : "Evening", day.rows.filter((r) => hour(r.start) >= 17)],
  ];

  const row = (r: DayRow) => {
    const lead = <span className="lr-when">{time(r.start)}</span>;
    if (r.kind === "meeting") {
      const prep = prepFor(r.start);
      const mprep = prepAt(mp, r.start, r.title);
      const ready = mprep && !mprep.nothing_new;
      const detail = (ready ? (mprep.brief.about ?? "").split(/(?<=[.!?])\s/)[0] : null) || prep?.context?.meeting?.prep || (mprep?.nothing_new ? `Nothing new to prep${mprep.checked ? `: I checked ${mprep.checked}` : ""}` : null) || (r.people.length ? `with ${r.people.slice(0, 3).join(", ")}` : null);
      const href = mprep ? evHref(r) : prep ? `/triage?item=${prep.id}` : null;
      return (
        <li key={`m-${r.start}-${r.title}`} className={`lr wide${r.past ? " dim" : ""}${r.free ? " cal-shown" : ""}`} data-ev={evKey(r)}>
          <div className="lr-main">
            {lead}
            <Link className="lr-t ev-open" href={evHref(r)} scroll={false}><span className="lr-text"><b>{r.title}</b>{detail ? <><span className="lr-dash"> — </span><span className="lr-subj">{detail}</span></> : null}</span></Link>
            <span className="lr-acts">
              {href ? <Link className="lr-btn" href={href} scroll={false} title="Open prep" aria-label="Open prep"><Icon name="doc" size={13} /></Link> : <span className="lr-btn ghost" aria-hidden />}
              <span className="lr-btn ghost" aria-hidden />
            </span>
            <span className={`lr-pill${r.past ? " none" : r.free ? " t-grey" : ready ? " t-teal" : prep ? " t-orange" : mprep ? " t-grey" : " none"}`}>{r.past ? "" : r.free ? "Doesn't block you" : ready ? "Prep ready" : prep ? "Prep needed" : mprep ? "Nothing new" : ""}</span>
            <span className="lr-time">{dur(r.start, r.end)}</span>
          </div>
        </li>
      );
    }
    if (r.kind === "block") {
      return (
        <li key={`b-${r.held.id}`} className="lr wide held" data-blk={r.held.id}>
          <div className="lr-main">
            {lead}
            <Link className="lr-t ev-open" href={blkHref(r.held.id)} scroll={false}><span className="lr-text"><b>{r.held.mode === "focus" && allReading(r.held.tasks) ? "Reading" : r.held.mode === "focus" ? (r.held.tasks.length > 1 ? `Focus, ${r.held.tasks.length} tasks` : `Focus${r.held.title ? `: ${r.held.title}` : ""}`) : "Away, off your phone"}</b><span className="lr-dash"> — </span><span className="lr-subj">{r.start <= now ? (t.away?.live && t.away.session.mode === r.held.mode ? "on now" : "not on right now") : `${r.held.event_id ? "on your calendar, " : ""}starts by itself`}</span></span></Link>
            <span className="lr-acts"><UnblockButton id={r.held.id} /><span className="lr-btn ghost" aria-hidden /></span>
            <span className="lr-pill t-teal">{r.held.mode === "focus" ? "Auto focus" : "Auto away"}</span>
            <span className="lr-time">{dur(r.start, r.end)}</span>
          </div>
        </li>
      );
    }
    return (
      <li key={`s-${r.start}`} className="lr wide sugg">
        <div className="lr-main">
          {lead}
          <span className="lr-t"><span className="lr-text"><b>{r.s.title}</b><span className="lr-dash"> — </span><span className="lr-subj">{r.s.detail}</span></span></span>
          <span className="lr-acts"><BlockMenu compact slot={{ start: r.start, end: r.end, mode: r.s.mode, options: r.s.options }} canWrite={day.canWrite} /></span>
          <span className={`lr-pill ${r.s.mode === "focus" ? "t-teal" : "t-yellow"}`}>{r.s.mode === "focus" ? "Suggest focus" : "Suggest away"}</span>
          <span className="lr-time">{dur(r.start, r.end)}</span>
        </div>
      </li>
    );
  };

  return (
    <main className="shell listpage calpage">
      <Nav on="calendar" profile={profile} score={score} counts={counts} />
      <header className="lp-head">
        <div>
          <h1>{day.isToday ? new Date().toLocaleDateString("en-US", { weekday: "long", timeZone: TZ }) : dateLabel(sel, { weekday: "long", month: "short", day: "numeric" })}</h1>
          <p className="sub">{!day.connected ? "Connect Google Calendar in Settings to see your day here."
            : day.isPast ? (meetingsAll ? `${plural(meetingsAll, "meeting")}` : "No meetings")
            : [day.isToday ? (left ? `${plural(left, "meeting")} left` : "No more meetings today") : meetingsAll ? plural(meetingsAll, "meeting") : "No meetings yet", openMin >= 30 ? `${dur(0, openMin * 60_000)} open` : null, sugg ? `${plural(sugg, "block")} I'd hold for you` : null].filter(Boolean).join(" · ")}</p>
        </div>
        {controls}
      </header>
      {groups.map(([label, rows]) => rows.length ? <section key={label} className="lg"><div className="lg-h"><span>{label}</span></div><ul className="lg-list">{rows.map(row)}</ul></section> : null)}
      {day.connected && !day.rows.length ? <p className="lp-empty">Nothing on your calendar {day.isToday ? "today" : "this day"}.</p> : null}
      {day.tomorrowLine ? <p className="lp-tom">{day.tomorrowLine}</p> : null}
      <Suspense fallback={null}><PrepFromQuery preps={mp} /></Suspense>
      <Suspense fallback={null}><BlockFromQuery blocks={panelBlocks(day.rows, t.away?.live ? t.away.session.mode : null)} shared={blockShared} /></Suspense>
      <Suspense fallback={null}><EventFromQuery events={day.rows.flatMap((r) => (r.kind === "meeting" ? [toPanel(r)] : []))} preps={mp} /></Suspense>
      <p className="lp-foot">{day.canWrite ? "Blocks go on each connected Google calendar as busy. Focus or Away starts by itself; delete the event from any of them to cancel." : <>Blocks are held here and start by themselves. <a href="/api/google/connect">Reconnect Google</a> once to put them on your calendar too.</>}</p>
    </main>
  );
}
