import Link from "next/link";
import type { Profile } from "@/lib/db";
import { activeMode } from "@/lib/db";
import { cookies } from "next/headers";
import { setTheme } from "./actions";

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

export async function Nav({ on, profile }: { on: Tab; profile: Profile }) {
  const theme = (await cookies()).get("bm_theme")?.value;
  // Cycle: system, then dark, then light, then back to system.
  const nextTheme = theme === "dark" ? "light" : theme === "light" ? "" : "dark";
  const themeLabel = theme === "dark" ? "Dark" : theme === "light" ? "Light" : "Auto";
  const mode = activeMode(profile);
  const until = profile.mode_until
    ? ` until ${new Date(profile.mode_until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}`
    : "";
  return (
    <nav>
      <Link className="brand" href="/"><Logo />Brief Me</Link>
      <form action={setTheme} style={{ display: "contents" }}>
        <input type="hidden" name="theme" value={nextTheme} />
        <button type="submit" className="theme" title={`Theme: ${themeLabel}. Tap to change.`} aria-label={`Theme: ${themeLabel}`}>
          {theme === "dark" ? "☾" : theme === "light" ? "☀" : "◐"}
        </button>
      </form>
      <Link className={`tab ${on === "settings" ? "on" : ""}`} href="/settings">What I know</Link>
      <Link className={`status ${mode ?? ""}`} href="/away"><i />{mode ? LABEL[mode] + until : profile.shadow_mode ? "Shadow mode" : "Watching"}</Link>
    </nav>
  );
}
