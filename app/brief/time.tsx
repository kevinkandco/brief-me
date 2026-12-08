import type { TimeSpent } from "@/lib/focus";

const TZ = "America/Los_Angeles";
// Biggest share in the brand green, then quieter tones. A project you marked Always that got no time
// shows as a thin orange sliver, so the zero is visible.
const TONES = ["var(--green)", "color-mix(in srgb, var(--away) 75%, transparent)", "var(--line2)", "color-mix(in srgb, var(--vac) 55%, transparent)", "var(--faint)", "var(--line)"];

/** Where your time went lately: one quiet bar and one sentence, details on tap. Never a card. */
export function TimeLine({ t }: { t: TimeSpent }) {
  const since = t.since ? new Date(t.since) : null;
  const sinceLabel = since && Number.isFinite(since.getTime()) ? `since ${since.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })}` : "lately";
  const total = t.buckets.reduce((a, b) => a + b.hours, 0);
  let tone = 0;
  const segs = t.buckets.map((b) => ({ ...b, color: b.hours === 0 ? "var(--hi)" : TONES[Math.min(tone++, TONES.length - 1)] }));
  return (
    <section className="lb b-time" id="ch-time">
      <div className="b-label">Where your time went <span className="n">{sinceLabel}</span></div>
      {total > 0 ? (
        <div className="bar" aria-hidden>
          {segs.map((b, i) => <i key={i} style={b.hours === 0 ? { flex: "0 0 4px", background: b.color } : { flex: b.hours, background: b.color }} title={`${b.label}: ${b.hours}h`} />)}
        </div>
      ) : null}
      <details>
        <summary>{t.summary}</summary>
        {segs.length ? (
          <ul>
            {segs.map((b, i) => (
              <li key={i}><span className="sw" style={{ background: b.color }} />{b.label}<span className="h">{b.hours ? `${Math.round(b.hours * 10) / 10}h` : "none"}{b.always ? " · marked Always" : ""}</span></li>
            ))}
          </ul>
        ) : null}
        <p className="src">From your Claude sessions, task timers, calendar and sent messages. A rough picture, not a timesheet.</p>
      </details>
    </section>
  );
}
