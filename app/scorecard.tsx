import Link from "next/link";
import type { Scorecard as Score } from "@/lib/firewall";

const h = (n: number) => (n >= 10 ? `${Math.round(n)}h` : n >= 1 ? `${Math.floor(n)}h ${Math.round((n % 1) * 60)}m` : `${Math.round(n * 60)}m`);

/**
 * The scorecard as one quiet line under the away receipt (Paper: "E · Scorecard, quiet line").
 * Tap to open the details. Shows nothing until there is something real to show.
 */
export function Scorecard({ s }: { s: Score | null }) {
  if (!s) return null;
  const b = s.blind;
  const hasBlind = b.briefme != null && b.baseline != null;
  const bits: string[] = [];
  if (s.open_hours > 0) bits.push(`${h(s.open_hours)} open`);
  if (s.interrupts > 0) bits.push(`${s.interrupts} ${s.interrupts === 1 ? "interrupt" : "interrupts"}${s.interrupts_graded ? `, ${s.interrupts_right === s.interrupts_graded && s.interrupts === 1 ? "worth it" : `${s.interrupts_right} worth it`}` : ""}`);
  if (!bits.length && !hasBlind) return null;
  return (
    <details className="score-line">
      <summary>
        <span>
          {bits.join(" · ")}
          {hasBlind ? <>{bits.length ? " · " : ""}<b className={b.lead! >= 0 ? "up" : "down"}>{b.lead! >= 0 ? "+" : ""}{b.lead} vs plain Claude</b></> : null}
        </span>
        <span className="chev" aria-hidden>›</span>
      </summary>
      <p>
        Last {s.days} days: {s.longest_gap_hours ? `longest stretch offline ${h(s.longest_gap_hours)} · ` : ""}{s.misses} {s.misses === 1 ? "miss" : "misses"}
        {s.agent_done ? ` · ${s.agent_done} done by agents${s.agent_reviewed ? `, ${s.agent_kept} kept as is` : ""}` : ""}.
      </p>
      <p>
        {hasBlind
          ? <>Blind test: you agreed with Brief Me {b.briefme}% of the time vs {b.baseline}% for plain Claude, from {b.graded} {b.graded === 1 ? "grade" : "grades"}.</>
          : "Blind grading vs plain Claude starts after the next check-in."}
        {b.left ? <> <Link href="/triage#blind">{b.left} left to grade →</Link></> : null}
      </p>
    </details>
  );
}
