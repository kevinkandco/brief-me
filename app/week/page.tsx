import Link from "next/link";
import "./week.css";
import { Nav } from "../nav";
import { GoalTabs } from "../goals/tabs";
import { LGroup, LRow, type LRowProps } from "../lrow";
import { PrepListen } from "../prep";
import { letGoGoalAction } from "../actions";
import { loadToday, plural } from "@/lib/today";
import { getWeek, listenMinutes, markLookbackSeen, monthView, weekOf, type GoalTime } from "@/lib/lookback";
import { SOURCE_NAME } from "@/lib/listfmt";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const DAY = 86_400_000;
const ymd = (d: Date | number) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");
const wk = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });

/**
 * Your week, looking back (Paper Pa14, A + E). No schedule and no button: it appears once Brief Me notices the
 * week winding down, and you can open any week (‹ ›) or zoom to the month. Time is shown against your goals.
 */
export default async function WeekPage({ searchParams }: { searchParams: Promise<{ w?: string; range?: string }> }) {
  const sp = await searchParams;
  const t = await loadToday();
  const { profile, score, items, waitingRows } = t;
  const nav = <Nav on="goals" profile={profile} score={score} counts={{ needs: items.length, waiting: waitingRows.length }} crumb={[{ label: "Goals", href: "/goals" }, { label: "Look back" }]} />;
  const month = sp.range === "month";
  const lb = await getWeek(sp.w && /^\d{4}-\d{2}-\d{2}$/.test(sp.w) ? sp.w : null);
  const d = lb.data;
  if (lb.id && !lb.seen_at && !month) await markLookbackSeen(lb.id);
  const start = weekOf(d.week_start);
  const prev = ymd(start.getTime() - 7 * DAY + 12 * 3600_000), next = ymd(start.getTime() + 7 * DAY + 12 * 3600_000);
  const isCurrent = start.getTime() + 7 * DAY > Date.now();

  const header = (
    <header className="wk-head">
      <div className="wk-tabs"><b>Goals</b><GoalTabs on="back" /></div>
      <div className="wk-eyebrow">
        <span>{month ? "YOUR MONTH" : `YOUR WEEK · ${d.range.toUpperCase()}`}</span>
        {!month ? (
          <span className="wk-nav">
            <Link href={`/week?w=${prev}`} aria-label="Week before">‹</Link>
            {isCurrent ? <span className="off">›</span> : <Link href={`/week?w=${next}`} aria-label="Week after">›</Link>}
          </span>
        ) : null}
        <span className="wk-switch">
          <Link className={month ? "" : "on"} href="/week">Week</Link>
          <Link className={month ? "on" : ""} href="/week?range=month">Month</Link>
        </span>
      </div>
    </header>
  );

  if (month) {
    const m = await monthView();
    const max = Math.max(4, ...m.goals.flatMap((g) => g.hours.map((h) => h ?? 0)), ...m.goals.flatMap((g) => g.planned.map((p) => p ?? 0)));
    const zero = m.goals.filter((g) => g.id && g.hours.filter((h) => h != null).length >= 3 && g.hours.every((h) => !h));
    return (
      <main className="shell wk">
        {nav}
        {header}
        <h1 className="wk-h">Five weeks against your goals</h1>
        <p className="wk-sub">Hours each week from your task timers and Claude Code. The line is what you planned.</p>
        <section className="wk-month">
          <div className="wk-mrow wk-mhead"><span />{m.weeks.map((w) => <Link key={w.ymd} href={`/week?w=${w.ymd}`}>{w.label}</Link>)}</div>
          {m.goals.filter((g) => g.id || g.hours.some((h) => h)).map((g) => (
            <div key={g.name} className={`wk-mrow t-${g.tone}`}>
              <span className="wk-mname"><i className={`wk-sw t-${g.tone}`} />{g.name}</span>
              {g.hours.map((h, i) => (
                <span key={i} className="wk-mcell" title={h == null ? "No look-back that week" : `${h}h${g.planned[i] ? ` of ${g.planned[i]} planned` : ""}`}>
                  {h == null ? <em>·</em> : <><b style={{ height: `${Math.max(2, (h / max) * 56)}px` }} />{g.planned[i] ? <u style={{ bottom: `${20 + (g.planned[i]! / max) * 56}px` }} /> : null}<small>{h}h</small></>}
                </span>
              ))}
            </div>
          ))}
        </section>
        {zero.map((g) => (
          <div key={g.id} className="wk-still">
            <span><b>{g.name}</b> got no time in five weeks. Still a goal?</span>
            <form action={letGoGoalAction}><input type="hidden" name="id" value={g.id!} /><input type="hidden" name="undo" value="1" /><button className="wk-btn" type="submit">Keep</button></form>
            <form action={letGoGoalAction}><input type="hidden" name="id" value={g.id!} /><button className="wk-btn quiet" type="submit">Park it</button></form>
          </div>
        ))}
        {!m.goals.some((g) => g.id) ? <p className="wk-empty">No goals yet. Add one on <Link href="/goals">Goals</Link>.</p> : null}
      </main>
    );
  }

  const ahead = d.goals.filter((g) => g.id);
  return (
    <main className="shell wk">
      {nav}
      {header}
      <h1 className="wk-h">{lb.headline}</h1>
      {d.summary ? <p className="wk-sub">{d.summary}</p> : null}
      <div className="wk-listen">
        {lb.id ? <PrepListen id={lb.id} src={`/audio/week/${lb.id}`} minutes={listenMinutes(lb.spoken_text)} label="Listen" /> : null}
        <span className="wk-meta">{lb.id ? `5 parts${d.quiet_since && !d.live ? ` · put together when you went quiet at ${clock(d.quiet_since)}` : ""}` : "The week so far. It's put together once the week winds down."}</span>
      </div>

      <section className="wk-sec">
        <div className="wk-label">TIME AGAINST YOUR GOALS<span>{d.total_hours ? `${d.total_hours}h tracked` : ""}</span></div>
        {d.total_hours ? (
          <div className="wk-bar" aria-hidden>{d.goals.filter((g) => g.hours).map((g) => <i key={g.name} className={`t-${g.tone}`} style={{ flexGrow: g.hours }} />)}</div>
        ) : null}
        <ul className="wk-goals">
          {d.goals.map((g) => <GoalLine key={g.name} g={g} />)}
        </ul>
        {!ahead.length ? <p className="wk-empty">Time isn&apos;t tied to goals yet. Add one on <Link href="/goals">Goals</Link>, or say yes to one I noticed there.</p> : null}
      </section>

      <div className="wk-two">
        <section className="wk-sec">
          <div className="wk-label">GOT DONE<span>{d.done_total}</span></div>
          <ul className="wk-list">
            {d.done.slice(0, 4).map((x) => <li key={x.title}><i className="ok">✓</i><span>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.title}</a> : x.title}{x.goal ? <em> · {x.goal}</em> : null}</span></li>)}
          </ul>
          {d.done_total > 4 ? <p className="wk-more">Plus {plural(d.done_total - 4, "small one")}: {d.done.slice(4, 9).map((x) => x.title).join(", ")}{d.done_total > 9 ? ", and more" : ""}.</p> : null}
          {!d.done_total ? <p className="wk-empty">Nothing checked off yet.</p> : null}
        </section>
        <section className="wk-sec wk-slip">
          <div className="wk-label">SLIPPED<span>{d.slipped.length}</span></div>
          {d.slipped.length ? (
            <ul className="lg-list">
              {d.slipped.map((x, i) => {
                const row: LRowProps = {
                  id: x.id ?? `plan-${i}`, source: x.source, subject: x.title, note: x.why, href: x.id ? `/triage?item=${x.id}` : x.url,
                  acts: x.id
                    ? [{ kind: "triage", action: "snooze", snooze: "next_week", label: "Move to next week", icon: "clock", doneLabel: "Monday" },
                      { kind: "triage", action: "dismiss", label: "Let it go", icon: "x", doneLabel: "Let go" }]
                    : [x.url ? { kind: "link", href: x.url, label: `Open in ${SOURCE_NAME[x.source ?? ""] ?? "your task tool"}`, icon: "open", external: true } : undefined, undefined],
                  pill: null, time: null,
                };
                return <LRow key={row.id} {...row} />;
              })}
            </ul>
          ) : <p className="wk-empty">Nothing slipped.</p>}
        </section>
      </div>

      <section className="wk-sec">
        <div className="wk-label">WHAT I KEPT OUT</div>
        <div className="wk-kept">
          <div><b>{d.kept.hours_back}h</b><span>back, from {plural(d.kept.pings, "ping")} I held</span></div>
          <div><b>{d.kept.interrupts ? `${d.kept.right}/${d.kept.interrupts}` : "0"}</b><span>{d.kept.interrupts ? "interrupts worth it" : "interrupts"}</span></div>
          <div><b>{d.kept.misses.length}</b><span>{d.kept.misses.length === 1 ? "miss" : "misses"}</span></div>
          {d.kept.days.length ? (
            <div className="wk-days" aria-label="Time back by day">
              {d.kept.days.map((x) => (
                <span key={x.day} title={`${x.minutes} min`}><b style={{ height: `${Math.max(2, Math.min(40, x.minutes / 6))}px` }} />{x.ping ? <i className="dot" /> : null}{x.miss ? <i className="dot miss" /> : null}<small>{wk(`${x.day}T19:00:00Z`).slice(0, 1)}</small></span>
              ))}
            </div>
          ) : null}
        </div>
        {d.kept.misses.length ? <p className="wk-more">Missed: {d.kept.misses.map((m) => m.title).join("; ")}. I&apos;ve learned from each.</p> : null}
      </section>

      {d.waiting.length ? (
        <LGroup label="STILL WAITING ON OTHERS" right={<Link href="/waiting">All ›</Link>}>
          {d.waiting.map((w) => (
            <LRow key={w.id} id={w.id} source={w.source} name={w.name} subject={w.subject} note={w.quiet ? `quiet ${w.quiet}d` : null} href={w.url ?? `/triage?item=${w.id}`}
              acts={[w.nudge ? { kind: "nudge", label: "Draft a nudge (never sent)", icon: "nudge" } : undefined, { kind: "triage", action: "done", label: "Close it", icon: "check", doneLabel: "Closed" }]}
              pill={{ text: w.quiet >= 3 ? `Quiet ${w.quiet}d` : "Waiting", tone: w.quiet >= 3 ? "orange" : "grey" }} time={null} />
          ))}
        </LGroup>
      ) : null}

      {d.claude.length ? (
        <section className="wk-sec">
          <div className="wk-label">WHAT CLAUDE DID</div>
          <ul className="wk-list">{d.claude.map((l) => <li key={l}><i className="ag">✳</i><span>{l}</span></li>)}</ul>
        </section>
      ) : null}

      {d.next.days.length ? (
        <section className="wk-sec">
          <div className="wk-label">NEXT WEEK&apos;S SHAPE</div>
          <div className="wk-next">
            {d.next.days.map((x) => (
              <Link key={x.ymd} href={`/calendar?d=${x.ymd}`} className={d.next.suggest?.ymd === x.ymd ? "pick" : ""}>
                <b>{x.label}</b>
                <span className="load"><i style={{ width: `${Math.min(100, (x.hours / 8) * 100)}%` }} /></span>
                <small>{x.meetings ? `${plural(x.meetings, "meeting")}${x.first ? ` · from ${x.first}` : ""}` : "Open"}</small>
              </Link>
            ))}
          </div>
          {d.next.suggest ? (
            <p className="wk-suggest">{d.next.suggest.label} <Link className="wk-btn" href={`/calendar?d=${d.next.suggest.ymd}`}>Block it</Link></p>
          ) : null}
        </section>
      ) : null}

      <p className="wk-close">{d.live ? "This fills in as the week goes. Nothing to do here." : d.quiet_since ? `You've been quiet since ${clock(d.quiet_since)}, so I'm holding everything.` : "Nothing needs you now."}</p>
    </main>
  );
}

function GoalLine({ g }: { g: GoalTime }) {
  return (
    <li className={`wk-goal t-${g.tone}`}>
      <i className={`wk-sw t-${g.tone}`} />
      <b>{g.name}</b>
      <span className="ln">{g.tone === "untied" ? "Meetings, mail and work that didn't map to a goal" : g.line}</span>
      <span className="h">{g.hours}h</span>
    </li>
  );
}

