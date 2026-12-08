import Link from "next/link";
import type { Profile } from "@/lib/db";
import { activeMode } from "@/lib/db";
import { cookies } from "next/headers";
import { setTheme } from "./actions";
import { ModeBar } from "./modebar";
import { TrackRecordChip } from "./scorecard";
import { scorecard, type Scorecard as Score } from "@/lib/firewall";

const LABEL: Record<string, string> = { focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" };
type Tab = "today" | "away" | "settings";

export function Logo() {
  return (
    <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
      {[3, 7, 11, 5, 13, 8, 4, 10, 6].map((h, i) => (
        <rect key={i} x={i * 2.5} y={(14 - h) / 2} width="1.4" height={h} rx=".7" fill="currentColor" opacity={i === 4 ? 1 : 0.55} />
      ))}
    </svg>
  );
}

const Sliders = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
);

/** The signal-bar chip opens the track record panel on every page. Pass `score` when the page already has it. */
export async function Nav({ on, profile, score }: { on: Tab; profile: Profile; score?: Score | null }) {
  const s = score === undefined ? await scorecard(7).catch(() => null) : score;
  const theme = (await cookies()).get("bm_theme")?.value;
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
  return (
    <>
    <nav>
      <Link className="brand" href="/"><Logo />Brief Me</Link>
      <form action={setTheme} style={{ display: "contents" }}>
        <input type="hidden" name="theme" value={nextTheme} />
        <button type="submit" className="theme" title={`Theme: ${themeLabel}. Tap to change.`} aria-label={`Theme: ${themeLabel}`}>
          {theme === "dark" ? "☾" : theme === "light" ? "☀" : "◐"}
        </button>
      </form>
      <Link className={`tab icon ${on === "settings" ? "on" : ""}`} href="/settings" title="What I know and settings" aria-label="What I know and settings"><Sliders /></Link>
      <Link className={`status ${mode ?? "is-live"}`} href="/away" title={mode ? undefined : "You're live: Brief Me lets through what needs you now."}><i />{mode ? LABEL[mode] + until : profile.shadow_mode ? "Shadow mode" : "Live"}</Link>
      <TrackRecordChip s={s} />
    </nav>
    {mode ? <ModeBar mode={mode} until={profile.mode_until ? new Date(profile.mode_until).toISOString() : null} untilLabel={untilLabel} nudge={on !== "away"} /> : null}
    </>
  );
}
