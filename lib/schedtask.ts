import { laAt } from "./notewhen";
import { plusDays, ymd } from "./comesback";
import { dayWords } from "./backto";

/**
 * Scheduled tasks (Paper "When Claude's work comes back", Pa2F, screens G to J). Pure rules and words, safe in the browser.
 * The setting belongs to the task, not to a run. Two failed runs in a row make one item, and a run that finishes clears it.
 */
export type Show = "changed" | "event" | "brief" | "out";
export type Run = {
  at: string;
  /** stuck: waiting on a prompt with nobody there. It counts as failed once it has sat for a while or the run has ended. */
  state: "running" | "stuck" | "done" | "failed";
  /** The Claude Code session, for runs on the Mac. */
  sid?: string | null;
  changed?: boolean;
  /** What it did, or why it stopped, in a sentence. */
  line?: string | null;
  /** The tool it had no permission for ("Bash"), when that's why it stopped. */
  tool?: string | null;
};
export type Task = {
  key: string; name: string;
  /** What to call a result: "your coach prep". */
  thing?: string | null;
  where: "mac" | "cloud"; mac?: string | null; cwd?: string | null; url?: string | null;
  /** The cloud task's own id and schedule, when Claude has listed them. */
  tid?: string | null; cron?: string | null; paused?: boolean;
  show: Show;
  /** Kevin picked it himself, so a run never changes it. */
  picked?: boolean;
  /** The calendar event it's for. */
  event?: { title: string; start: string } | null;
  runs: Run[];
  /** The latest result worth reading. */
  result?: { at: string; line: string; body: string | null; url: string | null; asks?: string | null } | null;
  /** The day it last sent an alert, so it's one a day at most. */
  alerted?: string | null;
  /** "Stop telling me": no more items about it failing, until a run finishes. */
  hush?: boolean;
};

export const KEEP_RUNS = 40;
const STUCK_FOR = 30 * 60_000;
const TZ = "America/Los_Angeles";

export const failed = (r: Run, now = Date.now()) => r.state === "failed" || (r.state === "stuck" && now - Date.parse(r.at) > STUCK_FOR);
/** Failed runs since one last finished, newest first. Runs still going don't count either way. */
export function failing(runs: Run[], now = Date.now()): Run[] {
  const out: Run[] = [];
  for (const r of [...runs].sort((a, b) => b.at.localeCompare(a.at))) {
    if (r.state === "done") break;
    if (failed(r, now)) out.push(r);
  }
  return out;
}

/** The last brief before the event: that morning, or the afternoon before when it starts early. Null when that's already gone. */
export function showAt(start: string, now = Date.now()): string | null {
  const day = ymd(start);
  const morning = laAt(day, 6, 0);
  const at = Date.parse(start) - morning < 90 * 60_000 ? laAt(plusDays(day, -1), 16, 0) : morning;
  return at > now ? new Date(at).toISOString() : null;
}

/** "Nothing changed", said a dozen ways. Used only for Mac runs, which can't say it outright. */
export const sameAsBefore = (text: string) =>
  /\b(no|zero|0) (new |other |further )?(changes?|commits?|updates?|emails?|items?|messages?)\b|\bnothing (new|changed|to (do|report|update|commit|sync|deploy|process))\b|\b(already|all|still) (up[- ]to[- ]date|in sync|current)\b|\bno action (was )?needed\b/i.test(text.slice(0, 1200));

// ---------- words ----------

const clock = (t: string | number) => {
  const s = new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  return s === "12:00 PM" ? "noon" : s.replace(":00", "");
};
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const shortName = (t: Task) => t.name.replace(/\s+task$/i, "");

export const failTitle = (t: Task) => `The ${shortName(t).replace(/^the /i, "")} task keeps stopping`;
export const failTag = (n: number) => `Stopped ${times(n)}`;
export function failRow(t: Task, r: Run): string {
  if (r.tool) return `It needs permission to use ${r.tool}. Allow it, or turn the task off.`;
  return r.line ? cap(r.line) : "It ends without finishing.";
}
export function failLede(r: Run): string {
  if (r.tool) return `Each run asks for permission to use ${r.tool}. Nobody is there to answer, so it ends without finishing.`;
  return r.line ? cap(r.line) : "Each run ends without finishing, and didn't say why.";
}
export const runWords = (r: Run, now = Date.now()) =>
  failed(r, now) ? (r.tool ? `Stopped at ${r.tool}` : "Didn't finish")
  : r.state === "running" ? "Running" : r.state === "stuck" ? `Waiting on ${r.tool ?? "you"}`
  : r.changed ? "Changed something" : "Nothing changed";
export function runDay(at: string, now = Date.now()): string {
  const d = ymd(at), t = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  const day = d === ymd(now) ? "Today" : d === plusDays(ymd(now), -1) ? "Yesterday" : new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
  return `${day}, ${t}`;
}

/** The tag on a result that's for something on the calendar: "At noon", "Tomorrow, 9 AM". */
export function eventTag(start: string, now = Date.now()): string | null {
  if (Date.parse(start) < now) return null;
  const d = dayWords(start, now);
  return d === "today" ? `At ${clock(start)}` : `${cap(d)}, ${clock(start)}`;
}
export const readTitle = (t: Task) => `Read ${t.thing || `what ${shortName(t)} found`}`;

export const SHOWS: { show: Show; label: string; hint: string }[] = [
  { show: "changed", label: "Only if something changed", hint: "Quiet the rest of the time" },
  { show: "event", label: "Before the event", hint: "" },
  { show: "brief", label: "In my next brief", hint: "Every run, whatever it found" },
  { show: "out", label: "Keep it out of my brief", hint: "You'd still hear if it stops working" },
];
export function showLines(t: Task, now = Date.now()): { head: string; sub: string } {
  if (t.show === "event" && t.event) return { head: `Before ${t.event.title}`, sub: Date.parse(t.event.start) > now ? `It's in the last brief before ${clock(t.event.start)} ${dayWords(t.event.start, now)}.` : "It's in the last brief before the next one." };
  const s = SHOWS.find((x) => x.show === t.show && x.show !== "event") ?? SHOWS[2];
  return { head: s.label, sub: `${s.hint}.` };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Every Wednesday" from a cron line, or from how far apart the runs are. Null when it isn't clear. */
export function rhythm(t: Pick<Task, "cron" | "runs">): string | null {
  const c = t.cron?.replace(/^CRON_TZ=\S+\s+/, "").trim().split(/\s+/);
  if (c?.length === 5) {
    const [, h, dom, , dow] = c;
    if (dom !== "*") return "Every month";
    if (/^[0-7]$/.test(dow)) return `Every ${DAYS[Number(dow) % 7]}`;
    if (dow === "1-5") return "Every weekday";
    if (dow !== "*") return "Every week";
    if (h === "*") return "Every hour";
    const every = h.match(/^\*\/([0-9]+)$/)?.[1];
    if (every) return `Every ${every} hours`;
    const n = h.split(",").length;
    return n === 1 && /^[0-9]+$/.test(h) ? "Every day" : n > 1 ? `${n} times a day` : null;
  }
  const at = t.runs.map((r) => Date.parse(r.at)).sort((a, b) => b - a).slice(0, 8);
  if (at.length < 4) return null;
  const gaps = at.slice(1).map((x, i) => (at[i] - x) / 3600_000).sort((a, b) => a - b);
  const mid = gaps[Math.floor(gaps.length / 2)];
  // Only say it when the runs really are evenly spaced.
  if (gaps[gaps.length - 1] > mid * 1.3 || gaps[0] < mid * 0.7) return null;
  return mid < 1.5 ? "Every hour" : mid < 20 ? `Every ${Math.round(mid)} hours` : mid < 30 ? "Every day" : mid > 150 && mid < 180 ? "Every week" : null;
}

/** The one quiet line in Behind the scenes for tasks that ran and had nothing for Kevin. */
export function quietLine(tasks: { name: string; changed: boolean }[]): { head: string; names: string } | null {
  if (!tasks.length) return null;
  const n = tasks.length, names = tasks.slice(0, 3).map((t) => cap(t.name));
  const more = n - names.length;
  const list = [...names, ...(more ? [`${more} more`] : [])];
  return {
    head: `${n} scheduled ${n === 1 ? "task" : "tasks"} ran${tasks.some((t) => t.changed) ? " quietly" : " and nothing changed"}`,
    names: `${list.length < 2 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`}.`,
  };
}

/** What a list item keeps about its task. */
export type SchedCtx = { key: string; kind: "fail" | "read" | "did" };

/** The tag on the row: "Stopped 4 times", "At noon". */
export const schedTag = (c: { sched?: SchedCtx; tag?: string | null } | null | undefined): string | null =>
  !c?.sched || !c.tag ? null : c.sched.kind === "fail" ? failTag(Number(c.tag) || 1) : eventTag(c.tag);
