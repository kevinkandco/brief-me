import type { TimeSpent } from "@/lib/focus";
import { TrPanel } from "../trpanel";

const TZ = "America/Los_Angeles";
// Biggest share in the brand green, then quieter tones. A project you marked Always that got no time
// shows as a thin orange sliver, so the zero is visible.
const TONES = ["var(--green)", "color-mix(in srgb, var(--away) 75%, transparent)", "var(--line2)", "color-mix(in srgb, var(--vac) 55%, transparent)", "var(--faint)", "var(--line)"];

/** Where your time went lately: a tiny bar and one faint sentence under the focus line. Tap opens the breakdown in a side panel (bottom sheet on phones). */
export function TimeLine({ t, compact = false }: { t: TimeSpent; compact?: boolean }) {
  const since = t.since ? new Date(t.since) : null;
  const sinceLabel = since && Number.isFinite(since.getTime()) ? `since ${since.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ })}` : "lately";
  const total = t.buckets.reduce((a, b) => a + b.hours, 0);
  let tone = 0;
  const segs = t.buckets.map((b) => ({ ...b, color: b.unseen ? "var(--line)" : b.hours === 0 ? "var(--hi)" : TONES[Math.min(tone++, TONES.length - 1)] }));
  return (
    <TrPanel wrap={compact ? "b-time mini" : "b-time"} title={`Where your time went ${sinceLabel}`} label={`Where your time went ${sinceLabel}`} line={compact ? <>
      <span className="txt">Your time {sinceLabel}</span>
      {total > 0 ? <span className="bar" aria-hidden>{segs.map((b, i) => <i key={i} style={b.hours === 0 ? { flex: "0 0 3px", background: b.color } : { flex: b.hours, background: b.color }} />)}</span> : null}
      <span className="chev" aria-hidden>›</span>
    </> : <>
      {total > 0 ? (
        <span className="bar" aria-hidden>
          {segs.map((b, i) => <i key={i} style={b.hours === 0 ? { flex: "0 0 3px", background: b.color } : { flex: b.hours, background: b.color }} />)}
        </span>
      ) : null}
      <span className="txt">{t.summary}</span>
    </>}>
      <div className="tp-body">
        {total > 0 ? (
          <span className="bar big" aria-hidden>
            {segs.map((b, i) => <i key={i} style={b.hours === 0 ? { flex: "0 0 3px", background: b.color } : { flex: b.hours, background: b.color }} />)}
          </span>
        ) : null}
        <p className="tp-sum">{t.summary}</p>
        {segs.length ? (
          <ul>
            {segs.map((b, i) => (
              <li key={i}><span className="sw" style={{ background: b.color }} />{b.label}<span className="h">{b.unseen ? "can't see it" : b.hours ? `${Math.round(b.hours * 10) / 10}h` : "none"}{b.always ? " · marked Always" : ""}</span></li>
            ))}
          </ul>
        ) : null}
        <p className="src">Your own time, not Claude's: Claude Code on your Mac, tasks you finished, meetings and messages you sent. A rough picture, not a timesheet.</p>
      </div>
    </TrPanel>
  );
}
