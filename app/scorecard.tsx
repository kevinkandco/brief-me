import Link from "next/link";
import type { Scorecard as Score } from "@/lib/firewall";

const h = (n: number) => (n >= 10 ? `${Math.round(n)}h` : n >= 1 ? `${Math.floor(n)}h ${Math.round((n % 1) * 60)}m` : `${Math.round(n * 60)}m`);

/**
 * The scorecard on the away receipt (Paper: "A · I'm back · Receipt + scorecard"): open space,
 * interrupts and how many were worth it, misses, agent work kept, and the blind test vs plain Claude.
 */
export function Scorecard({ s }: { s: Score | null }) {
  if (!s) return null;
  const b = s.blind;
  return (
    <section className="score">
      <div className="score-h"><span>Your scorecard · {s.days} days</span><span className="dim">graded by you</span></div>
      <div className="score-grid">
        <div><b>{h(s.open_hours)}</b><span>open space{s.longest_gap_hours ? ` · longest ${h(s.longest_gap_hours)}` : ""}</span></div>
        <div><b>{s.interrupts}</b><span>{s.interrupts === 1 ? "interrupt" : "interrupts"}{s.interrupts_graded ? ` · ${s.interrupts_right} worth it` : ""}</span></div>
        <div><b>{s.misses}</b><span>misses you reported</span></div>
        <div><b>{s.agent_done}</b><span>done by agents{s.agent_reviewed ? ` · ${s.agent_kept} kept as is` : ""}</span></div>
      </div>
      <div className="score-vs">
        {b.briefme != null && b.baseline != null ? (
          <>
            <div className="vs-h"><span>Blind test vs plain Claude</span><b className={b.lead! >= 0 ? "up" : "down"}>{b.lead! >= 0 ? "+" : ""}{b.lead} pts</b></div>
            <div className="bar"><span className="k">Brief Me</span><span className="track"><span className="fill me" style={{ width: `${b.briefme}%` }} /></span><span className="v">{b.briefme}%</span></div>
            <div className="bar"><span className="k">Plain</span><span className="track"><span className="fill" style={{ width: `${b.baseline}%` }} /></span><span className="v">{b.baseline}%</span></div>
            <p className="dim">Calls you agreed with, from {b.graded} blind {b.graded === 1 ? "grade" : "grades"}.{b.week2 != null && b.week1 != null ? ` Lead ${b.week2 > b.week1 ? "widened" : "didn't widen"} in week 2 (${b.week1} → ${b.week2}).` : ""}{b.left ? <> <Link href="/triage#blind">{b.left} left to grade →</Link></> : null}</p>
          </>
        ) : (
          <p className="dim">{b.left ? <>Grade a few calls blind and I&apos;ll show how I compare with plain Claude. <Link href="/triage#blind">{b.left} ready →</Link></> : "Every check-in now records my calls and plain Claude's on the same items. Blind grading starts with the next one."}</p>
        )}
      </div>
    </section>
  );
}
