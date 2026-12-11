import { createHash } from "node:crypto";
import { sql, USER_ID } from "./db";
import { accessToken, gmailAccounts } from "./gmail";
import { listKnowledge } from "./knowledge";
import { getIntegration, saveIntegration } from "./realtime";
import { pipeline } from "./pipeline";
import { readSet } from "./calprefs";

/**
 * The calendar listener (cost plan, layer 1). Reads every connected Google calendar in code and does the
 * calendar plumbing the check-in used to do with Claude:
 *  - MEETING PREP: a 'cal:<eventId>' prep item for meetings in the next 48 hours that have other people on
 *    them, handed to the judge to write the prep line;
 *  - CLOSE PREP once a meeting starts, or when it's cancelled;
 *  - CONFLICTS: accepted or tentative meetings that overlap in the next 7 days, closed when the overlap is gone.
 * Runs every few minutes from the poll, but only does work when the calendar changed (a hash of what it read
 * stands in for a sync cursor, since Google won't give a sync token for a bounded time window).
 */

const EVERY_MIN = 5;
const TZ = "America/Los_Angeles";

type Att = { self?: boolean; resource?: boolean; organizer?: boolean; responseStatus?: string; email?: string; displayName?: string };
type GEvent = {
  id: string; iCalUID?: string; status?: string; summary?: string; htmlLink?: string; description?: string; transparency?: string;
  eventType?: string; recurringEventId?: string; attachments?: unknown[];
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  attendees?: Att[]; organizer?: { self?: boolean; email?: string };
};
type Ev = { cal: string; id: string; uid: string; title: string; start: Date; end: Date; url: string | null; others: Att[]; mine: boolean; busy: boolean; recurring: boolean; rich: boolean; cancelled: boolean };

async function readCalendars(from: Date, to: Date): Promise<Ev[] | null> {
  const accounts = (await gmailAccounts().catch(() => [])).filter((a) => a.canCalendar);
  if (!accounts.length) return null;
  const out = new Map<string, Ev>();
  let ok = false;
  // Only busy calendars (Settings › Calendars): shown ones never get prep or clash alerts.
  const jobs = (await Promise.all(accounts.map(async (a) => (await readSet(a.acct)).filter((c) => c.busy).map((c) => ({ a, cal: c.id }))))).flat();
  for (const { a, cal } of jobs) {
    try {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", showDeleted: "true", orderBy: "startTime", maxResults: "250" });
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events?${q}`, { headers: { Authorization: `Bearer ${await accessToken(a.acct)}` } });
      if (!res.ok) continue;
      ok = true;
      const j = (await res.json()) as { items?: GEvent[] };
      for (const e of j.items ?? []) {
        if (!e.start?.dateTime || !e.end?.dateTime) continue; // all-day holds never need prep or clash
        if (e.eventType && e.eventType !== "default") continue; // focus time, out of office, working location
        const self = e.attendees?.find((x) => x.self);
        if (self?.responseStatus === "declined") continue;
        const others = (e.attendees ?? []).filter((x) => !x.self && !x.resource && x.responseStatus !== "declined");
        const uid = e.iCalUID ?? e.id;
        const ev: Ev = {
          cal, id: e.id, uid, title: (e.summary ?? "").trim() || "(no title)", start: new Date(e.start.dateTime), end: new Date(e.end.dateTime),
          url: e.htmlLink ?? null, others, cancelled: e.status === "cancelled",
          mine: !self || self.responseStatus === "accepted" || self.responseStatus === "tentative" || !!e.organizer?.self,
          busy: e.transparency !== "transparent", recurring: !!e.recurringEventId,
          rich: (e.description?.trim().length ?? 0) > 40 || (e.attachments?.length ?? 0) > 0,
        };
        // The same meeting on two calendars counts once; a live copy beats a cancelled one.
        const prev = out.get(uid);
        if (!prev || (prev.cancelled && !ev.cancelled)) out.set(uid, ev);
      }
    } catch (e) {
      console.error("calsync", a.acct, cal, (e as Error).message);
    }
  }
  return ok ? [...out.values()] : null;
}

const minutes = (e: Ev) => Math.round((e.end.getTime() - e.start.getTime()) / 60_000);
const hhmm = (d: Date) => d.toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" });
const clock = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const name = (a: Att) => a.displayName?.trim() || a.email || "someone";

export async function syncCalendar({ force = false } = {}): Promise<{ ran: boolean; prep?: number; closed?: number; conflicts?: number; why?: string }> {
  const mode = await pipeline();
  if (mode === "agent") return { ran: false, why: "agent mode" };
  const state = (await getIntegration<{ at?: number; hash?: string }>("calsync")) ?? {};
  if (!force && state.at && Date.now() - state.at < EVERY_MIN * 60_000) return { ran: false, why: "fresh" };
  await saveIntegration("calsync", { at: Date.now() });

  const now = new Date();
  const events = await readCalendars(new Date(now.getTime() - 3 * 3600_000), new Date(now.getTime() + 7 * 86_400_000));
  if (!events) return { ran: false, why: "no calendar access" };
  const db = sql();

  // Prep loops whose meeting has started close every run, changed or not (time moves on its own).
  let closed = 0;
  if (mode === "code") {
    const started = await db`update loops set status = 'closed', closed_reason = 'Meeting started', closed_at = now()
      where user_id = ${USER_ID} and dedupe_key like 'cal:%' and kind = 'prep' and status in ('open','snoozed')
      and (context->'meeting'->>'start') is not null and (context->'meeting'->>'start')::timestamptz <= now() returning id`;
    closed += started.length;
  }

  const hash = createHash("sha1").update(JSON.stringify(events.map((e) => [e.uid, e.start.getTime(), e.end.getTime(), e.title, e.cancelled, e.mine, e.others.length]))).digest("hex");
  if (!force && hash === state.hash) return { ran: true, prep: 0, closed, conflicts: 0, why: "no change" };

  const live = events.filter((e) => !e.cancelled);
  const known = (await listKnowledge().catch(() => [])).filter((k) => k.status === "confirmed" && k.priority === "always");
  const vip = new Set(known.flatMap((k) => [k.key, ...k.aliases].map((x) => x.toLowerCase())));
  const openPeople = new Set((await db<{ c: string }[]>`select lower(counterparty) as c from loops where user_id = ${USER_ID} and status in ('open','waiting','snoozed') and counterparty is not null`).map((r) => r.c));
  const matters = (e: Ev) => e.others.some((a) => (a.email && (vip.has(a.email.toLowerCase()) || [...openPeople].some((c) => c.includes(a.email!.toLowerCase())))) || (a.displayName && openPeople.has(a.displayName.toLowerCase())));

  // MEETING PREP: next 48 hours, other people on it. Routine recurring meetings only when there's
  // something new: a doc or agenda on the invite, or someone with an open item or who always matters.
  const soon = live.filter((e) => e.mine && e.others.length > 0 && e.start > now && e.start.getTime() < now.getTime() + 48 * 3600_000 && (!e.recurring || e.rich || matters(e)));
  let prep = 0;
  const actions: string[] = [];
  for (const e of soon) {
    const meeting = { title: e.title, start: e.start.toISOString(), minutes: minutes(e), attendees: e.others.length + 1, url: e.url, with: e.others.slice(0, 6).map(name) };
    const urgency = e.start.getTime() - now.getTime() < 24 * 3600_000 ? "today" : "later";
    if (mode !== "code") { actions.push(`prep ${e.title}`); continue; }
    const [row] = await db<{ id: string; fresh: boolean }[]>`
      insert into loops (user_id, dedupe_key, kind, title, why, category, counterparty, source, source_url, urgency, status, due_at, context)
      values (${USER_ID}, ${`cal:${e.id}`}, 'prep', ${`Prep for ${e.title}`}, ${`${hhmm(e.start)} with ${meeting.with.slice(0, 3).join(", ")}${e.others.length > 3 ? ` and ${e.others.length - 3} more` : ""}.`},
              'scheduling', ${meeting.with[0] ?? null}, 'gcal', ${e.url}, ${urgency}, 'open', ${e.start},
              ${db.json({ ahead: "meeting", meeting, by: "code", judge: "pending", judge_from: "calendar", cal: e.cal })})
      on conflict (user_id, dedupe_key) do update set
        due_at = excluded.due_at,
        urgency = case when loops.status in ('open','snoozed') then excluded.urgency else loops.urgency end,
        context = jsonb_set(coalesce(loops.context, '{}'::jsonb), '{meeting}', coalesce(loops.context->'meeting', '{}'::jsonb) || jsonb_build_object('title', ${e.title}::text, 'start', ${meeting.start}::text, 'minutes', ${meeting.minutes}::int, 'url', ${e.url}::text))
          || case when (loops.context->'meeting'->>'start') is distinct from ${meeting.start}::text and loops.status in ('open','snoozed')
               then jsonb_build_object('change', ${`Moved to ${hhmm(e.start)}`}::text, 'change_at', now(), 'judge', 'pending') else '{}'::jsonb end,
        last_seen_at = now()
      returning id, (xmax = 0) as fresh`;
    if (row?.fresh) prep++;
  }

  // Cancelled meetings take their prep with them.
  if (mode === "code") {
    for (const e of events.filter((x) => x.cancelled)) {
      const r = await db`update loops set status = 'closed', closed_reason = 'Meeting cancelled', closed_at = now()
        where user_id = ${USER_ID} and dedupe_key = ${`cal:${e.id}`} and status in ('open','snoozed') returning id`;
      closed += r.length;
    }
  }

  // CONFLICTS: two meetings with other people that Kevin is going to (solo blocks and timeboxes don't count), at the same time, in the next 7 days.
  const mine = live.filter((e) => e.mine && e.busy && e.others.length > 0 && e.start > now).sort((a, b) => a.start.getTime() - b.start.getTime());
  const pairs: [Ev, Ev][] = [];
  for (let i = 0; i < mine.length; i++) for (let j = i + 1; j < mine.length && mine[j].start < mine[i].end; j++) {
    if (mine[j].uid !== mine[i].uid && mine[j].title !== mine[i].title) pairs.push([mine[i], mine[j]]);
  }
  let conflicts = 0;
  const keys = pairs.map(([a, b]) => `conflict:${[a.id, b.id].sort().join(":")}`);
  for (const [k, [a, b]] of pairs.map((p, i) => [keys[i], p] as const)) {
    if (mode !== "code") { actions.push(`conflict ${a.title} / ${b.title}`); continue; }
    const r = await db`
      insert into loops (user_id, dedupe_key, kind, title, why, category, source, source_url, urgency, status, due_at, context)
      values (${USER_ID}, ${k}, 'prep', ${`Resolve: ${a.title} overlaps ${b.title}`}, ${`Both are on your calendar ${hhmm(b.start)}.`}, 'scheduling', 'gcal', ${a.url},
              ${a.start.getTime() - now.getTime() < 24 * 3600_000 ? "today" : "later"}, 'open', ${a.start},
              ${db.json({ ahead: "conflict", by: "code", conflict: { when: b.start.toISOString(), a: a.title, b: b.title, detail: `${a.title} runs until ${clock(a.end)}; ${b.title} starts at ${clock(b.start)}. Pick one or move one.` } })})
      on conflict (user_id, dedupe_key) do nothing returning id`;
    conflicts += r.length;
  }
  // Clashes code found that are gone now (one moved, was declined or cancelled).
  if (mode === "code") {
    const gone = await db`update loops set status = 'closed', closed_reason = 'The overlap is gone', closed_at = now()
      where user_id = ${USER_ID} and dedupe_key like 'conflict:%' and context->>'by' = 'code' and status in ('open','snoozed')
      and not (dedupe_key = any(${keys}::text[])) returning id`;
    closed += gone.length;
  }

  await saveIntegration("calsync", { at: Date.now(), hash });
  const summary = mode === "code"
    ? `Calendar: ${prep} new to prep, ${conflicts} new clash${conflicts === 1 ? "" : "es"}, ${closed} closed`
    : `Calendar (shadow): would track ${actions.length ? actions.slice(0, 6).join("; ") : "nothing new"}`;
  await db`insert into events (user_id, type, summary, scanned) values (${USER_ID}, 'run', ${summary.slice(0, 500)}, ${events.length})`.catch(() => {});
  return { ran: true, prep, closed, conflicts };
}
