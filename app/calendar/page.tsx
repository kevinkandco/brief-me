import Link from "next/link";
import { Nav } from "../nav";
import { BlockMenu } from "../blockmenu";
import { Icon } from "../icons";
import { UnblockButton } from "../unblock";
import { calendarDay, startDueBlock, type DayRow } from "@/lib/blocks";
import { hmFull } from "@/lib/day";
import { loadToday, plural } from "@/lib/today";
import { preps as loadPreps, prepAt } from "@/lib/prep";
import { Suspense } from "react";
import { PrepFromQuery } from "../prep";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const hour = (ms: number) => Number(new Date(ms).toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
const dur = (s: number, e: number) => { const m = Math.round((e - s) / 60_000); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`; };
const time = (ms: number) => hmFull(ms).replace(" AM", "a").replace(" PM", "p");

/**
 * Calendar (Paper D, Dec 10): today as one list in the same rows as Needs you. Meetings show whether prep is
 * ready; open stretches come with a suggested Focus or Away block you can hold in one tap ("Block it ▾"), which
 * puts a busy event on the calendar and starts the mode by itself.
 */
export default async function CalendarPage() {
  await startDueBlock().catch(() => null);
  const now0 = Date.now();
  const [t, day, mp] = await Promise.all([loadToday(), calendarDay(), loadPreps(new Date(now0 - 18 * 3600_000), new Date(now0 + 36 * 3600_000))]);
  const { profile, score, items, waitingRows, ahead } = t;
  const now = Date.now();
  const prepFor = (start: number) => ahead.find((i) => i.context?.ahead === "meeting" && i.context.meeting?.start && Math.abs(new Date(i.context.meeting.start).getTime() - start) < 60_000);
  const left = day.rows.filter((r) => r.kind === "meeting" && !r.past).length;
  const openMin = day.shape?.freeMin ?? 0;
  const sugg = day.rows.filter((r) => r.kind === "suggest").length;
  const next = day.rows.find((r) => r.kind === "meeting" && r.start > now);
  const groups: [string, DayRow[]][] = [
    ["This morning", day.rows.filter((r) => hour(r.start) < 12)],
    ["This afternoon", day.rows.filter((r) => hour(r.start) >= 12 && hour(r.start) < 17)],
    ["Tonight", day.rows.filter((r) => hour(r.start) >= 17)],
  ];

  const row = (r: DayRow) => {
    const lead = <span className="lr-when">{time(r.start)}</span>;
    if (r.kind === "meeting") {
      const prep = prepFor(r.start);
      const mprep = prepAt(mp, r.start, r.title);
      const ready = mprep && !mprep.nothing_new;
      const detail = (ready ? (mprep.brief.about ?? "").split(/(?<=[.!?])\s/)[0] : null) || prep?.context?.meeting?.prep || (mprep?.nothing_new ? `Nothing new to prep${mprep.checked ? `: I checked ${mprep.checked}` : ""}` : null) || (r.people.length ? `with ${r.people.slice(0, 3).join(", ")}` : null);
      const href = mprep ? `/calendar?prep=${mprep.id}` : prep ? `/triage?item=${prep.id}` : null;
      return (
        <li key={`m-${r.start}-${r.title}`} className={`lr wide${r.past ? " dim" : ""}`}>
          <div className="lr-main">
            {lead}
            <span className="lr-t"><span className="lr-text"><b>{r.title}</b>{detail ? <><span className="lr-dash"> — </span><span className="lr-subj">{detail}</span></> : null}</span></span>
            <span className="lr-acts">
              {href ? <Link className="lr-btn" href={href} scroll={false} title="Open prep" aria-label="Open prep"><Icon name="doc" size={13} /></Link> : <span className="lr-btn ghost" aria-hidden />}
              <span className="lr-btn ghost" aria-hidden />
            </span>
            <span className={`lr-pill${r.past ? " none" : ready ? " t-teal" : prep ? " t-orange" : mprep ? " t-grey" : " none"}`}>{r.past ? "" : ready ? "Prep ready" : prep ? "Prep needed" : mprep ? "Nothing new" : ""}</span>
            <span className="lr-time">{dur(r.start, r.end)}</span>
          </div>
        </li>
      );
    }
    if (r.kind === "block") {
      return (
        <li key={`b-${r.held.id}`} className="lr wide held">
          <div className="lr-main">
            {lead}
            <span className="lr-t"><span className="lr-text"><b>{r.held.mode === "focus" ? `Focus${r.held.title ? `: ${r.held.title}` : ""}` : "Away, off your phone"}</b><span className="lr-dash"> — </span><span className="lr-subj">{r.held.event_id ? "on your calendar, " : ""}starts by itself</span></span></span>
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
          <span className={`lr-pill ${r.s.mode === "focus" ? "t-yellow" : "t-grey"}`}>{r.s.mode === "focus" ? "Suggest focus" : "Suggest away"}</span>
          <span className="lr-time">{dur(r.start, r.end)}</span>
        </div>
      </li>
    );
  };

  return (
    <main className="shell listpage calpage">
      <Nav on="calendar" profile={profile} score={score} counts={{ needs: items.length, waiting: waitingRows.length, next: next ? hmFull(next.start).replace(/ (AM|PM)$/, "") : null }} />
      <header className="lp-head">
        <div>
          <h1>{new Date().toLocaleDateString("en-US", { weekday: "long", timeZone: TZ })}</h1>
          <p className="sub">{day.connected
            ? [left ? `${plural(left, "meeting")} left` : "No more meetings today", openMin >= 30 ? `${dur(0, openMin * 60_000)} open` : null, sugg ? `${plural(sugg, "block")} I'd hold for you` : null].filter(Boolean).join(" · ")
            : "Connect Google Calendar in Settings to see your day here."}</p>
        </div>
      </header>
      {groups.map(([label, rows]) => rows.length ? <section key={label} className="lg"><div className="lg-h"><span>{label}</span></div><ul className="lg-list">{rows.map(row)}</ul></section> : null)}
      {day.connected && !day.rows.length ? <p className="lp-empty">Nothing on your calendar today.</p> : null}
      {day.tomorrowLine ? <p className="lp-tom">{day.tomorrowLine}</p> : null}
      <Suspense fallback={null}><PrepFromQuery preps={mp} /></Suspense>
      <p className="lp-foot">{day.canWrite ? "Blocks go on each connected Google calendar as busy. Focus or Away starts by itself; delete the event from any of them to cancel." : <>Blocks are held here and start by themselves. <a href="/api/google/connect">Reconnect Google</a> once to put them on your calendar too.</>}</p>
    </main>
  );
}
