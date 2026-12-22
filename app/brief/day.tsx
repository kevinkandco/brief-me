import { allReading } from "@/lib/readkey";
import { busyRun, clock, dur, hm, hmFull, type DayShape } from "@/lib/day";
import { BlockMenu } from "../blockmenu";
import type { calendarDay } from "@/lib/blocks";

/**
 * Your day (Paper: "Brief, tightened (Dec 8)", E): one thin strip of meetings vs open windows, so the
 * groups under Needs you ("Before 11", "In your 3:00 window") read against it. Never a calendar.
 */
export function DayStrip({ d, tomorrow = false }: { d: DayShape; tomorrow?: boolean }) {
  const span = d.to - d.from;
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / span) * 100))}%`;
  const run = busyRun(d);
  const travel = d.blocks.find((b) => b.kind === "travel" && b.end > d.now);
  const labels: { at: number; text: string }[] = [];
  if (d.current && !tomorrow) labels.push({ at: d.current.start, text: `Now · open till ${hm(d.current.end)}` });
  if (run) labels.push({ at: run.start, text: run.n > 1 ? `${hm(run.start)} to ${hm(run.end)} · ${run.n} meetings` : `${hmFull(run.start)}` });
  const later = d.windows.find((w) => w !== d.current && run && w.start >= run.end);
  if (later) labels.push({ at: later.start, text: `${hm(later.start)} · open` });
  if (travel) labels.push({ at: travel.start, text: `${hm(travel.start)} travel` });
  // Keep labels from running into each other on a narrow screen.
  const shown = labels.sort((a, b) => a.at - b.at).filter((l, i, all) => i === 0 || (l.at - all[i - 1].at) / span > 0.22);
  const windows = d.windows.length;
  const first = d.blocks.find((b) => b.kind === "busy");
  return (
    <section className="lb dayx" id="ch-day">
      <div className="b-label">{tomorrow ? "Tomorrow" : "Your day"} <span className="n">{tomorrow
        ? (first ? `first meeting ${hmFull(first.start)}` : "")
        : windows ? `${windows} open ${windows === 1 ? "window" : "windows"} · ${dur(d.freeMin)} free` : "no open time left"}</span></div>
      <div className="dayx-strip" aria-hidden>
        {tomorrow ? null : <i className="past" style={{ left: 0, width: pct(d.now - d.from) }} />}
        {d.windows.map((w, i) => <i key={`w${i}`} className={`open${w === d.current ? " now" : ""}`} style={{ left: pct(w.start - d.from), width: pct(w.end - w.start) }} />)}
        {d.blocks.map((b, i) => <i key={`b${i}`} className={b.kind} title={`${hmFull(b.start)} ${b.title}`} style={{ left: pct(b.start - d.from), width: `calc(${pct(b.end - b.start)} - 2px)` }} />)}
        {tomorrow ? null : <b className="nowline" style={{ left: pct(d.now - d.from) }} />}
      </div>
      {tomorrow ? null : <div className="dayx-labels">
        {shown.map((l, i) => <span key={i} style={{ left: pct(l.at - d.from) }}>{l.text}</span>)}
      </div>}
    </section>
  );
}


type Day = Awaited<ReturnType<typeof calendarDay>>;
const len = (s: number, e: number) => dur(Math.round((e - s) / 60_000));

/**
 * Your day, as words (Kevin, Dec 10, on the strip: "this tells me nothing"). What's left today, one line each:
 * the time, what it is, how long. Open stretches say what fits and can be blocked in one tap.
 */
const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function DayList({ day }: { day: Day }) {
  const now = Date.now();
  const rows = day.rows.filter((r) => r.end > now);
  if (!rows.length) return day.tomorrowLine ? <section className="lb dayl" id="ch-day"><div className="b-label">Tomorrow</div><p className="h2-tom">{sentence(day.tomorrowLine.replace(/^[^:]+:\s*/, ""))}</p></section> : null;
  const meetings = rows.filter((r) => r.kind === "meeting").length;
  const free = day.shape?.freeMin ?? 0;
  return (
    <section className="lb dayl h2-rest" id="ch-day">
      <div className="b-label">Rest of today <span className="n">{[meetings ? `${meetings} ${meetings === 1 ? "meeting" : "meetings"}` : "no meetings", free >= 30 ? `${dur(free)} open` : null].filter(Boolean).join(" · ")}</span></div>
      <ul>
        {rows.map((r) => {
          const start = Math.max(r.start, r.kind === "meeting" ? r.start : now);
          return (
            <li key={`${r.kind}-${r.start}`} className={`h2-r k-${r.kind}`}>
              <span className="tm">{r.start <= now ? "Now" : clock(start)}</span>
              {r.kind === "meeting" ? (
                <span className="tx"><b>{r.title}</b>{r.people.length ? <span className="n"> — with {r.people.slice(0, 3).join(", ")}</span> : null}</span>
              ) : r.kind === "block" ? (
                <span className="tx"><b>{r.held.mode === "focus" && allReading(r.held.tasks) ? "Reading" : r.held.mode === "focus" ? `Focus${r.held.title ? `: ${r.held.title}` : ""}` : "Away, off your phone"}</b><span className="n"> — until {hmFull(r.end)}, starts by itself</span></span>
              ) : (
                <span className="tx"><b>{r.s.title}{r.start <= now ? ` until ${hmFull(r.end)}` : ""}</b><span className="n"> — {r.s.detail}</span></span>
              )}
              {r.kind === "suggest" ? <BlockMenu compact slot={{ start: Math.max(r.start, Math.ceil(now / 300_000) * 300_000), end: r.end, mode: r.s.mode, options: r.s.options }} canWrite={day.canWrite} /> : <span className="dur">{len(start, r.end)}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
