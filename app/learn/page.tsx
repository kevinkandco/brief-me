import Link from "next/link";
import { Nav } from "../nav";
import { CodeRules, LearnQueue, LearnedList } from "./queue";
import { listRules } from "@/lib/rules";
import { getProfile } from "@/lib/db";
import { nextQuickCheck, scorecard } from "@/lib/firewall";
import { guesses, learnedThisWeek } from "@/lib/learn";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const when = (d: Date) => {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days < 1 ? "today" : days < 2 ? "yesterday" : new Date(d).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
};

function Meter({ label, score }: { label: string; score: number | null }) {
  const n = score == null ? 0 : Math.max(score > 0 ? 1 : 0, Math.round(score * 5));
  return (
    <span className="lq-meter">
      <span>{label}</span>
      <span className="meter" aria-label={score == null ? "not enough yet" : `${n} of 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}</span>
    </span>
  );
}

/**
 * The learning place (Paper "Learning place (Dec 8)", A and B). Like triage, one thing at a time:
 * timing checks and who-matters guesses, then the rules picked up this week with where they came from.
 */
export default async function Learn() {
  const [profile, check, gs, learned, score, rules] = await Promise.all([
    getProfile(), nextQuickCheck().catch(() => null), guesses().catch(() => []), learnedThisWeek().catch(() => []), scorecard(7).catch(() => null), listRules(),
  ]);
  const waiting = (check?.left ?? 0) + gs.length;
  const k = score?.knowing;
  return (
    <main className="shell learn">
      <Nav on="today" profile={profile} crumb={[{ label: "Help me learn you" }]} />
      <div className="b-eyebrow">Learning{waiting ? ` · ${waiting} waiting` : ""}</div>
      <h1 className="h-page">Help me learn you</h1>
      <p className="sub">A few quick answers teach me more than a week of watching. Each one changes what reaches you next.</p>
      {k ? (
        <div className="lq-meters">
          <Meter label="Needs you" score={k.needs.score} />
          <Meter label="Timing" score={k.timing.score} />
          <Meter label="Who matters" score={k.matters.score} />
        </div>
      ) : null}

      <LearnQueue check={check} checksLeft={check?.left ?? 0} guesses={gs} />

      <LearnedList items={learned.map((l) => ({ id: l.id, rule: l.rule, from: l.from, when: when(l.created_at) }))} />

      {rules.length ? (
        <CodeRules items={rules.map((r) => ({ id: r.id, match: r.match, verdict: r.verdict, why: r.evidence ?? "", active: r.active, hits: r.hits }))} />
      ) : null}

      <p className="lq-how" id="how">
        Triage teaches me too. Wrong call and Not mine become rules right away, and so does your answer when I say I&apos;m not sure.
        Wrong call works on what I kept out too. Later tells me when you want things, and once you push the same sender to later a few times,
        that becomes a rule. Dismiss just this one clears it and teaches nothing.
      </p>
      <p className="lq-back"><Link href="/brief">Back to your brief</Link></p>
    </main>
  );
}
