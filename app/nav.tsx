import Link from "next/link";
import type { Profile } from "@/lib/db";
import { activeMode } from "@/lib/db";

const LABEL: Record<string, string> = { focus: "Focus", away: "Away", offline: "Offline", vacation: "Vacation" };

export function Nav({ on, profile }: { on: "today" | "away" | "settings"; profile: Profile }) {
  const mode = activeMode(profile);
  return (
    <nav>
      <span className="brand">Brief Me</span>
      <Link className={on === "today" ? "on" : ""} href="/">Today</Link>
      <Link className={on === "away" ? "on" : ""} href="/away">Away</Link>
      <Link className={on === "settings" ? "on" : ""} href="/settings">What matters</Link>
      {mode ? (
        <span className={`pill ${mode}`}>
          {LABEL[mode]}
          {profile.mode_until ? ` until ${new Date(profile.mode_until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" })}` : ""}
        </span>
      ) : null}
      {profile.shadow_mode ? <span className="pill shadow">Shadow mode</span> : null}
    </nav>
  );
}
