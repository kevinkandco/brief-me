import Link from "next/link";
import { TrPanel } from "./trpanel";
import { CHECK_MIN, PING_MIN, type Scorecard as Score } from "@/lib/firewall";

const back = (min: number) => {
  if (min < 60) return `${Math.max(1, Math.round(min))} ${Math.round(min) === 1 ? "minute" : "minutes"}`;
  const h = Math.round(min / 60);
  return `${h} ${h === 1 ? "hour" : "hours"}`;
};
const DOW = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
const DAY = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });
const TRUST_AT = 50;

function Meter({ score }: { score: number | null }) {
  const n = score == null ? 0 : Math.max(score > 0 ? 1 : 0, Math.round(score * 5));
  return <span className="meter" aria-label={score == null ? "not enough yet" : `${n} of 5`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}</span>;
}

/**
 * Brief Me's track record (Paper: "Track record + quick checks", v2 A). Closed: a 7-day sparkline of time
 * given back and one line. Open: how that time adds up, the week, and how well Brief Me knows Kevin in
 * four areas. Quiet by design: never a card. Shows nothing until there is something real.
 */
/** The header chip: signal bars and time back; opens the same panel from any page. */
export function TrackRecordChip({ s }: { s: Score | null }) {
  if (!s) return null;
  const tb = s.time_back;
  if (tb.minutes <= 0 && !s.interrupts && !s.misses && !s.blind.graded) return null;
  const short = tb.minutes < 60 ? `${Math.max(1, Math.round(tb.minutes))}m` : `${Math.round(tb.minutes / 60)}h`;
  return (
    <TrPanel chip label={`My track record: ${back(tb.minutes)} back this week`} line={<><span className="bars" aria-hidden><i /><i /><i /></span>{short}</>}>
      <TrackRecordBody s={s} />
    </TrPanel>
  );
}

export function Scorecard({ s, quiet = false }: { s: Score | null; quiet?: boolean }) {
  if (!s) return null;
  const tb = s.time_back;
  const b = s.blind;
  const max = Math.max(1, ...tb.by_day.map((d) => d.minutes));
  const pings = s.interrupts === 0 ? "no pings" : `${s.interrupts} ${s.interrupts === 1 ? "ping" : "pings"}${s.interrupts_graded ? `, ${s.interrupts_right === s.interrupts_graded ? (s.interrupts === 1 ? "worth it" : "all worth it") : `${s.interrupts_right} worth it`}` : ""}`;
  const learning = (b.graded ?? 0) < TRUST_AT;
  const sub = [pings, s.misses ? `${s.misses} ${s.misses === 1 ? "miss" : "misses"}` : null, learning ? "still learning you" : null].filter(Boolean).join(" · ");
  if (tb.minutes <= 0 && !s.interrupts && !s.misses && !b.graded) return null;

  return (
    <TrPanel quiet={quiet} line={<>
        <span className="spark" aria-hidden>{tb.by_day.map((d) => <i key={d.day} style={{ height: `${Math.max(3, Math.round((d.minutes / max) * 26))}px` }} />)}</span>
        <span className="txt">
          <span className="big"><b>{back(tb.minutes)} back</b> this week</span>
          <span className="small">{sub}</span>
        </span>
        <span className="chev" aria-hidden>›</span>
      </>}>

      <TrackRecordBody s={s} />
    </TrPanel>
  );
}

/** The detail behind the track record: time back, the week, how well Brief Me knows you. Opens in the side panel. */
export function TrackRecordBody({ s }: { s: Score }) {
  const tb = s.time_back;
  const k = s.knowing;
  const b = s.blind;
  const max = Math.max(1, ...tb.by_day.map((d) => d.minutes));
  const learning = (b.graded ?? 0) < TRUST_AT;
  const pingDays = tb.by_day.filter((d) => d.ping).map((d) => DAY(d.day));
  const missDays = tb.by_day.filter((d) => d.miss).map((d) => DAY(d.day));
  return (
      <div className="tr-open">
      <p className="tr-why">
        I held {tb.pings} {tb.pings === 1 ? "ping" : "pings"} and did {tb.checks} {tb.checks === 1 ? "check" : "checks"} across your apps so you didn&apos;t have to.
        At about {PING_MIN} minutes a ping and {CHECK_MIN} a check, that&apos;s {back(tb.minutes)}.
      </p>
      <div className="tr-week">
        <div className="bars">
          {tb.by_day.map((d) => (
            <div key={d.day} className="col">
              {d.ping ? <span className="mk ping" title="I pinged you" /> : d.miss ? <span className="mk miss" title="A miss" /> : null}
              <span className="bar" style={{ height: `${Math.max(3, Math.round((d.minutes / max) * 48))}px` }} />
            </div>
          ))}
        </div>
        <div className="days">{tb.by_day.map((d) => <span key={d.day}>{DOW(d.day)}</span>)}</div>
        {pingDays.length || missDays.length ? (
          <div className="legend">
            {pingDays.length ? <span><span className="mk ping" />{pingDays.join(", ")}, I pinged you{s.interrupts_graded && s.interrupts_right === s.interrupts_graded ? ". Worth it." : "."}</span> : null}
            {missDays.length ? <span><span className="mk miss" />{missDays.join(", ")}, {missDays.length === 1 && s.misses === 1 ? "a miss" : "misses"}</span> : null}
          </div>
        ) : null}
      </div>

      <div className="tr-know">
        <div className="h">How well I know you</div>
        <p className="hint">Each bar shows how sure I am in that area.</p>
        <div className="tr-row">
          <div className="top"><span>When something needs you</span><Meter score={k.needs.score} /></div>
          <p>{k.needs.total ? <>Caught {k.needs.caught} of {k.needs.total}.{s.misses ? ` Missed ${s.misses === 1 ? "one" : s.misses}${missDays.length ? ` (${missDays.join(", ")})` : ""}.` : " No misses this week."}</> : "Nothing has needed you yet this week."}</p>
        </div>
        <div className="tr-row">
          <div className="top"><span>The right moment</span><Meter score={k.timing.score} /></div>
          <p>{b.graded && b.briefme != null && b.baseline != null
            ? <>You agreed with my timing {b.briefme}% of the time. Plain Claude got {b.baseline}%. {learning ? `${b.graded} checks is too few to call. I'll know at about ${TRUST_AT}.` : `That's from ${b.graded} checks.`}</>
            : <>Check a few of my calls and this fills in.</>}</p>
        </div>
        <div className="tr-row">
          <div className="top"><span>What&apos;s connected</span><Meter score={k.connected.score} /></div>
          <p>{k.connected.tied ? <>Tied {k.connected.tied} of {k.connected.total} things to {k.connected.topics} {k.connected.topics === 1 ? "topic" : "topics"} you&apos;re working on.</> : "Nothing tied to your projects yet this week."}</p>
        </div>
        <div className="tr-row">
          <div className="top"><span>Who and what matters</span><Meter score={k.matters.score} /></div>
          <p>
            You&apos;ve confirmed {k.matters.people} {k.matters.people === 1 ? "person" : "people"} and {k.matters.projects} {k.matters.projects === 1 ? "project" : "projects"}.
            {k.matters.waiting ? <> <Link href="/learn">{k.matters.waiting} of my guesses are waiting on you.</Link></> : null}
          </p>
        </div>
      </div>
      <Link className="btn primary tr-more" href="/learn">{b.left + k.matters.waiting ? "Help me learn faster" : "See what I've learned"}</Link>
    </div>
  );
}
