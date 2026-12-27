/** Small formatting helpers shared by the list pages. */
const TZ = "America/Los_Angeles";

/** "now", "25m", "3h", "Tue", "Dec 4": how long ago, as short as it can be. */
export function shortAgo(iso: string | Date | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  const m = Math.round((now - t) / 60_000);
  if (m < 2) return "now";
  if (m < 60) return `${m}m`;
  if (m < 20 * 60) return `${Math.round(m / 60)}h`;
  if (m < 6 * 24 * 60) return new Date(t).toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
}

/** "Tue" or "Dec 4", for "you asked Tue". Today reads "today". */
export function dayWord(iso: string | Date, now = Date.now()): string {
  const d = new Date(iso);
  const same = (a: Date, b: Date) => a.toLocaleDateString("en-CA", { timeZone: TZ }) === b.toLocaleDateString("en-CA", { timeZone: TZ });
  if (same(d, new Date(now))) return "today";
  if (same(d, new Date(now - 86_400_000))) return "yesterday";
  if (now - d.getTime() < 6 * 86_400_000) return d.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
}

/** First name from "Dana Lee <dana@x.com>", "Claude: brief-me", or an email. */
export function firstName(c: string | null | undefined): string | null {
  if (!c) return null;
  if (/^(Claude|Codex):/.test(c)) return c.split(":")[0];
  const n = c.replace(/\s*<[^>]+>/, "").replace(/"/g, "").trim();
  if (!n) return null;
  if (n.includes("@")) { const f = n.split("@")[0].split(/[._-]/)[0]; return f ? f[0].toUpperCase() + f.slice(1) : null; }
  return n.split(/\s+/)[0];
}

/** Tomorrow at 9 AM Pacific, for Later. */
export function tomorrowNine(now = new Date()): string {
  const ymd = new Date(now.getTime() + 86_400_000).toLocaleDateString("en-CA", { timeZone: TZ });
  const off = new Date(`${ymd}T12:00:00Z`).toLocaleString("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";
  return new Date(`${ymd}T09:00:00${off}`).toISOString();
}

export const SOURCE_NAME: Record<string, string> = { gmail: "Gmail", slack: "Slack", calendar: "Calendar", notion: "Notion", asana: "Asana", linear: "Linear", github: "GitHub", claude: "Claude", claude_task: "Claude", codex: "Codex", sunsama: "Sunsama" };
