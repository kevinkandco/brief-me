import Link from "next/link";
import type { Scorecard as Score } from "@/lib/firewall";

const h = (n: number) => (n >= 10 ? `${Math.round(n)}h` : n >= 1 ? `${Math.floor(n)}h ${Math.round((n % 1) * 60)}m` : `${Math.round(n * 60)}m`);

/**
 * Brief Me's track record, in plain words: how much offline time it protected, how often it pinged you,
 * what it missed, and (once you've graded some) whether its calls beat plain Claude's. One quiet line at
 * the end of the brief; tap for what each number means. Shows nothing until there is something real.
 */
export function Scorecard({ s }: { s: Score | null }) {
  if (!s) return null;
  const b = s.blind;
  const hasBlind = b.briefme != null && b.baseline != null;
  const pings = s.interrupts === 0 ? "no pings" : `${s.interrupts} ${s.interrupts === 1 ? "ping" : "pings"}${s.interrupts_graded ? `, ${s.interrupts_right} worth it` : ""}`;
  const bits: string[] = [];
  if (s.open_hours > 0) bits.push(`${h(s.open_hours)} offline`, pings);
  else if (s.interrupts > 0) bits.push(pings);
  if (s.misses) bits.push(`${s.misses} ${s.misses === 1 ? "miss" : "misses"}`);
  if (!bits.length && !hasBlind) return null;
  return (
    <details className="score-line">
      <summary>
        <span>
          My track record, last {s.days} days: {bits.join(" · ")}
          {hasBlind ? <>{bits.length ? " · " : ""}<b className={b.lead! >= 0 ? "up" : "down"}>{b.lead! >= 0 ? "+" : ""}{b.lead} vs plain Claude</b></> : null}
        </span>
        <span className="chev" aria-hidden>›</span>
      </summary>
      <p>How well I guarded your time.</p>
      <ul>
        {s.open_hours > 0 ? <li><b>{h(s.open_hours)} offline</b>: time you were away, focused or offline that I didn&apos;t break into{s.longest_gap_hours ? ` (longest stretch ${h(s.longest_gap_hours)})` : ""}.</li> : null}
        <li><b>{s.interrupts === 0 ? "No pings" : pings}</b>: times I interrupted you{s.interrupts ? ", and whether you said it was worth it" : ""}.</li>
        <li><b>{s.misses} {s.misses === 1 ? "miss" : "misses"}</b>: things I should have brought you sooner and didn&apos;t.</li>
        {s.agent_done ? <li><b>{s.agent_done} done by agents</b>{s.agent_reviewed ? `, ${s.agent_kept} kept as is` : ""}.</li> : null}
      </ul>
      <p>
        {hasBlind
          ? <>Blind test: you agreed with my calls {b.briefme}% of the time vs {b.baseline}% for plain Claude, from {b.graded} {b.graded === 1 ? "grade" : "grades"}.</>
          : <>Am I better than just asking Claude? Grade a few calls side by side, unlabeled, and the score shows up here.</>}
        {b.left ? <> <Link href="/triage#blind">Grade {b.left} {b.left === 1 ? "call" : "calls"} →</Link></> : hasBlind ? null : " The first ones arrive after the next check-in."}
      </p>
    </details>
  );
}
