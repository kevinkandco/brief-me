import Link from "next/link";
import type { Profile } from "@/lib/db";
import { activeMode } from "@/lib/db";
import { cookies } from "next/headers";
import { setTheme } from "./actions";
import { ModeBar } from "./modebar";
import { TrackRecordChip } from "./scorecard";
import { scorecard, type Scorecard as Score } from "@/lib/firewall";
import { LivePill, type PastBrief } from "./livepill";
import { heartbeat } from "@/lib/away";
import { sql, USER_ID } from "@/lib/db";

const TZ = "America/Los_Angeles";
const KIND: Record<string, string> = { morning: "Morning brief", evening: "Evening brief", back_from_away: "Welcome-back brief", adhoc: "Catch-up brief" };
const hm = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const dayKey = (d: Date) => d.toLocaleDateString("en-US", { timeZone: TZ });

/** The last few briefs for the Live pill: versions saved within two minutes of each other count as one. */
async function pastBriefs(): Promise<PastBrief[]> {
  const rows = await sql()<{ id: string; kind: string; created_at: Date; chars: number }[]>`
    select id, kind, created_at, coalesce(length(spoken_text), length(body_md), 0)::int as chars from briefs
    where user_id = ${USER_ID} order by created_at desc limit 16`.catch(() => []);
  const out: PastBrief[] = [];
  let lastAt = Infinity;
  for (const r of rows) {
    const d = new Date(r.created_at), at = d.getTime();
    if (lastAt - at < 120_000) continue;
    lastAt = at;
    const secs = Math.max(20, Math.round((r.chars || 0) / 15));
    const day = dayKey(d) === dayKey(new Date()) ? "Today" : d.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });
    out.push({ id: r.id, kind: KIND[r.kind] ?? "Brief", when: `${day} ${hm(d)}`, dur: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` });
    if (out.length >= 5) break;
  }
  // The newest one is the brief you're looking at; the rest are earlier.
  return out.slice(1);
}
import { Rail, type RailCounts, type RailTab } from "./rail";
import { Logo } from "./icons";

const LABEL: Record<string, string> = { focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" };
type Tab = "today" | "away" | "settings" | "needs" | "waiting" | "goals" | "calendar" | "reading" | "brief";
const RAIL: Record<Tab, RailTab> = { today: "home", away: null, settings: "settings", needs: "needs", waiting: "needs", goals: "goals", calendar: "calendar", reading: "reading", brief: null };

export { Logo };

const Sliders = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
);

/** The signal-bar chip opens the track record panel on every page. Pass `score` when the page already has it. */
/** `counts` fills the left nav's numbers; pages that already load the day pass them, others show none. */
/** Where you are, upper left: "Home › Brief". The last step is the page you're on; the rest link back. */
export type Crumb = { label: string; href?: string };
const CRUMB: Partial<Record<Tab, Crumb[]>> = {
  needs: [{ label: "Needs you" }],
  waiting: [{ label: "Needs you", href: "/needs" }, { label: "Waiting on" }],
  goals: [{ label: "Goals" }],
  calendar: [{ label: "Calendar" }],
  reading: [{ label: "Reading" }],
  settings: [{ label: "Settings" }],
};

function Crumbs({ trail }: { trail: Crumb[] }) {
  const all: Crumb[] = [{ label: "Home", href: "/" }, ...trail];
  return (
    <ol className="crumbs" aria-label="You are here">
      {all.map((c, i) => {
        const last = i === all.length - 1;
        return (
          <li key={i}>
            {i ? <span className="cr-sep" aria-hidden>›</span> : null}
            {last || !c.href ? <span className="cr-on" aria-current={last ? "page" : undefined}>{c.label}</span> : <Link href={c.href}>{c.label}</Link>}
          </li>
        );
      })}
    </ol>
  );
}

export async function Nav({ on, profile, score, counts, crumb }: { on: Tab; profile: Profile; score?: Score | null; counts?: RailCounts; crumb?: Crumb[] }) {
  const s = score === undefined ? await scorecard(7).catch(() => null) : score;
  const jar = await cookies();
  const theme = jar.get("bm_theme")?.value;
  const beat = heartbeat(profile);
  const briefs = activeMode(profile) ? [] : await pastBriefs();
  const railPinned = jar.get("bm_rail")?.value === "pinned";
  // Cycle: system, then dark, then light, then back to system.
  const nextTheme = theme === "dark" ? "light" : theme === "light" ? "" : "dark";
  const themeLabel = theme === "dark" ? "Dark" : theme === "light" ? "Light" : "Auto";
  const mode = activeMode(profile);
  const until = profile.mode_until
    ? ` until ${new Date(profile.mode_until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}`
    : "";
  const untilLabel = profile.mode_until
    ? (mode === "vacation"
      ? new Date(profile.mode_until).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Los_Angeles" })
      : new Date(profile.mode_until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }))
    : null;
  const trail = mode ? null : crumb ?? CRUMB[on] ?? null;
  return (
    <>
    <nav className={trail ? "has-crumbs" : undefined}>
      <Rail on={RAIL[on]} counts={counts} pinned={railPinned} quiet={!!mode} />
      {trail ? <Crumbs trail={trail} /> : <Link className="brand" href="/"><Logo />Brief Me</Link>}
      <form action={setTheme} style={{ display: "contents" }}>
        <input type="hidden" name="theme" value={nextTheme} />
        <button type="submit" className="theme" title={`Theme: ${themeLabel}. Tap to change.`} aria-label={`Theme: ${themeLabel}`}>
          {theme === "dark" ? "☾" : theme === "light" ? "☀" : "◐"}
        </button>
      </form>
      <Link className={`tab icon ${on === "settings" ? "on" : ""}`} href="/settings" title="What I know and settings" aria-label="What I know and settings"><Sliders /></Link>
      {mode ? <Link className={`status ${mode}`} href="/away"><i />{LABEL[mode] + until}</Link>
        : <LivePill label={profile.shadow_mode ? "Shadow mode" : "Live"} last={beat.last ? hm(beat.last) : null} next={hm(beat.next)} late={beat.late} briefs={briefs} />}
      <TrackRecordChip s={s} />
    </nav>
    {mode ? <ModeBar mode={mode} until={profile.mode_until ? new Date(profile.mode_until).toISOString() : null} untilLabel={untilLabel} nudge={on !== "away"} /> : null}
    </>
  );
}
