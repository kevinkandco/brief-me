import { after } from "next/server";
import { sql, USER_ID } from "./db";
import { accessToken, gmailAccounts } from "./gmail";
import { calendars, calKey, readSet } from "./calprefs";

const TZ_ = "America/Los_Angeles";

/**
 * What was on your calendar while you were away, so the welcome-back brief can say where you were
 * and what you had ("You were at the dentist, then lunch with Dana"). Reads Google Calendar directly
 * for each connected Google account that granted calendar access (read only). Without that, it falls
 * back to the meetings the check-in already knows about (prep items with a start time).
 */
export type Away = {
  title: string; start: Date; end: Date | null; location: string | null; allDay: boolean; kind: "meeting" | "event" | "ooo" | "place";
  /** First names of the other people on it ("Steve"), when the calendar lists them. */
  people?: string[];
  /** From a calendar you only show (Settings › Calendars): you see it, but it never takes your time. */
  shown?: boolean;
  /** Which calendar it came from: "primary" or Google's calendar id. */
  cal?: string;
  /** Everything the event panel shows (Google events only). */
  detail?: EvDetail;
};

/** One event's full details, for the event panel: who, where, how to join, the agenda. */
export type EvDetail = {
  id: string; acct: string; link: string | null; location: string | null; join: string | null; joinLabel: string | null;
  /** The event's description as Google stores it (may hold simple HTML); capped. */
  notes: string | null;
  organizer: { name: string | null; email: string | null; self: boolean } | null;
  people: { name: string | null; email: string | null; status: string; organizer: boolean; optional: boolean; self: boolean }[];
  recurring: boolean;
  /** Your own answer to the invite. */
  mine: string | null;
};

type Attendee = { self?: boolean; resource?: boolean; responseStatus?: string; email?: string; displayName?: string; organizer?: boolean; optional?: boolean };
const ROLE = /^(info|hello|hi|team|support|admin|noreply|no-reply|calendar|events|office|sales|contact|help|bookings?)$/i;
/** A first name for someone on an invite: their display name, else the front of their email ("steve@…" → Steve). */
export function firstName(a: Attendee): string | null {
  const d = a.displayName?.trim();
  if (d && !d.includes("@")) return d.split(/\s+/)[0];
  const local = (a.email ?? "").split("@")[0].split(/[._+-]/)[0];
  if (!/^[a-z]{2,14}$/i.test(local) || ROLE.test(local)) return null;
  return local[0].toUpperCase() + local.slice(1).toLowerCase();
}

type GEvent = {
  id?: string; htmlLink?: string; description?: string; hangoutLink?: string; recurringEventId?: string;
  organizer?: { email?: string; displayName?: string; self?: boolean };
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string; label?: string }[]; conferenceSolution?: { name?: string } };
  status?: string; summary?: string; location?: string; eventType?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  attendees?: Attendee[];
  workingLocationProperties?: { type?: string; homeOffice?: unknown; officeLocation?: { label?: string }; customLocation?: { label?: string } };
};

// ---- One calendar read serves the whole page -----------------------------------------------------------
// A page used to ask Google for each window it needed (today 8-8, today 0-24, tomorrow, the next 14 hours,
// the week...), one account after another: five or six round trips, about half a second each, on every
// load and every live refresh. Now one read covers a week back to nine days ahead for all accounts at
// once, and every window inside it is cut from that. It's reused for a minute, and served (while a fresh
// read runs) for up to ten, so moving between pages doesn't wait on Google. Writes call forgetCalendar().

type Slot = { ev: Away; s: number; e: number };
type Read = { slots: Slot[]; ok: boolean };
const FRESH_MS = 60_000, STALE_MS = 10 * 60_000;
const offsetOf = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleString("en-US", { timeZone: TZ_, timeZoneName: "longOffset" }).match(/GMT([+-]\d{2}:\d{2})/)?.[1] ?? "-08:00";
const ptMidnight = (ymd: string) => new Date(`${ymd}T00:00:00${offsetOf(ymd)}`).getTime();
const ymdPT = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ_ });

async function readGoogle(from: Date, to: Date, max: number): Promise<Read | null> {
  const accounts = (await gmailAccounts().catch(() => [])).filter((a) => a.canCalendar);
  if (!accounts.length) return null;
  let ok = false;
  // Every calendar you haven't turned off in Settings › Calendars, on every account, side by side.
  const jobs = (await Promise.all(accounts.map(async (a) => (await readSet(a.acct)).map((c) => ({ a, c }))))).flat();
  const per = await Promise.all(jobs.map(async ({ a, c }) => {
    try {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(max) });
      const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.id)}/events?${q}`, { headers: { Authorization: `Bearer ${await accessToken(a.acct)}` }, signal: AbortSignal.timeout(6000) });
      if (!res.ok) return [];
      ok = true;
      const j = (await res.json()) as { items?: GEvent[] };
      const out: Slot[] = [];
      for (const e of j.items ?? []) {
        if (e.status === "cancelled" || e.eventType === "focusTime") continue;
        if (e.attendees?.some((x) => x.self && x.responseStatus === "declined")) continue;
        const allDay = !e.start?.dateTime;
        const start = new Date(e.start?.dateTime ?? `${e.start?.date}T00:00:00`);
        const end = e.end?.dateTime || e.end?.date ? new Date(e.end?.dateTime ?? `${e.end?.date}T00:00:00`) : null;
        // Where it sits in real time, for cutting windows: all-day events run midnight to midnight Pacific.
        const s = allDay && e.start?.date ? ptMidnight(e.start.date) : start.getTime();
        const en = allDay && e.end?.date ? ptMidnight(e.end.date) : end ? end.getTime() : s + 1;
        if (e.eventType === "workingLocation") {
          const w = e.workingLocationProperties;
          const where = w?.type === "homeOffice" ? "home" : w?.officeLocation?.label ?? w?.customLocation?.label ?? null;
          if (where && c.busy) out.push({ ev: { title: where, start, end, location: where, allDay, kind: "place", cal: c.id }, s, e: en });
          continue;
        }
        const title = (e.summary ?? "").trim();
        if (!title) continue;
        const meeting = (e.attendees?.length ?? 0) > 1;
        const people = [...new Set((e.attendees ?? []).filter((x) => !x.self && !x.resource && x.responseStatus !== "declined").map(firstName).filter((x): x is string => !!x))];
        out.push({ ev: { title, start, end, location: e.location?.split("\n")[0].trim() || null, allDay, kind: e.eventType === "outOfOffice" ? "ooo" : meeting ? "meeting" : "event", people, detail: detailOf(e, a.acct), cal: c.id, ...(c.busy ? {} : { shown: true }) }, s, e: en });
      }
      return out;
    } catch { return []; }
  }));
  return { slots: per.flat(), ok };
}

const URL_RE = /https?:\/\/[^\s<>"')]+/g;
const JOIN_RE = /(zoom\.us\/(j|my|s)\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup|webex\.com\/|whereby\.com\/|around\.co\/|riverside\.fm\/)/i;
function joinName(u: string) {
  return /zoom\.us/i.test(u) ? "Zoom" : /meet\.google/i.test(u) ? "Google Meet" : /teams\.microsoft/i.test(u) ? "Teams" : /webex/i.test(u) ? "Webex" : /whereby/i.test(u) ? "Whereby" : "the call";
}

function detailOf(e: GEvent, acct: string): EvDetail | undefined {
  if (!e.id) return undefined;
  const video = e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video" && p.uri)?.uri ?? e.hangoutLink ?? null;
  // No conference attached: a call link pasted into the location or the description still counts.
  const pasted = video ? null : [e.location ?? "", e.description ?? ""].join(" ").match(URL_RE)?.find((u) => JOIN_RE.test(u)) ?? null;
  const join = video ?? pasted;
  const loc = e.location?.trim() || null;
  const self = (e.attendees ?? []).find((x) => x.self);
  return {
    id: e.id, acct, link: e.htmlLink ?? null,
    location: loc && !(join && loc.includes(join)) && !/^https?:\/\//.test(loc) ? loc : null,
    join, joinLabel: join ? (e.conferenceData?.conferenceSolution?.name ?? joinName(join)) : null,
    notes: e.description?.trim() ? e.description.trim().slice(0, 12_000) : null,
    organizer: e.organizer ? { name: e.organizer.displayName ?? null, email: e.organizer.email ?? null, self: !!e.organizer.self } : null,
    people: (e.attendees ?? []).filter((x) => !x.resource).slice(0, 60).map((x) => ({ name: x.displayName?.trim() || null, email: x.email ?? null, status: x.responseStatus ?? "needsAction", organizer: !!x.organizer, optional: !!x.optional, self: !!x.self })),
    recurring: !!e.recurringEventId,
    mine: self?.responseStatus ?? null,
  };
}

type Entry = { from: number; to: number; at: number; p: Promise<Read | null>; done: boolean; val: Read | null };
const reads = new Map<string, Entry>();
let generation = 0;

/** Drop what's cached, after Brief Me writes to the calendar (a held block, a cancelled one). */
export function forgetCalendar() { reads.clear(); generation++; }

function load(key: string, from: number, to: number, max: number): Promise<Read | null> {
  const now = Date.now();
  const hit = reads.get(key);
  const start = () => {
    const gen = generation;
    const entry: Entry = { from, to, at: Date.now(), p: null as unknown as Promise<Read | null>, done: false, val: hit?.val ?? null };
    entry.p = readGoogle(new Date(from), new Date(to), max).then((r) => {
      entry.done = true; entry.val = r;
      if (gen !== generation && reads.get(key) === entry) reads.delete(key);
      return r;
    }, () => { entry.done = true; if (reads.get(key) === entry) reads.delete(key); return null; });
    reads.set(key, entry);
    if (reads.size > 40) reads.delete(reads.keys().next().value as string);
    return entry;
  };
  if (!hit) return start().p;
  const age = now - hit.at;
  if (age < FRESH_MS) return hit.done ? Promise.resolve(hit.val) : hit.val?.ok ? Promise.resolve(hit.val) : hit.p;
  // Stale but recent: answer now with what we had, and read again in the background.
  if (age < STALE_MS && hit.done && hit.val?.ok) {
    const next = start();
    try { after(() => next.p); } catch { /* outside a request: it just runs */ }
    return Promise.resolve(hit.val);
  }
  return start().p;
}

/** The wide window around today that most pages need: a week back to nine days ahead, Pacific days. */
function wideWindow(now = Date.now()) {
  const today = ymdPT(now);
  const day = (n: number) => ymdPT(ptMidnight(today) + n * 86_400_000 + 12 * 3600_000);
  return { key: `wide:${today}`, from: ptMidnight(day(-7)), to: ptMidnight(day(9)) };
}

/** A short fingerprint of which calendars are read and how, so a change in Settings misses the cache. */
async function prefsSig(): Promise<string> {
  const { cals } = await calendars().catch(() => ({ cals: [] }));
  return cals.filter((c) => c.choice !== "off").map((c) => `${calKey(c)}:${c.choice[0]}`).join(",");
}

/**
 * What's on the calendar between two times. Only busy calendars by default: everything that plans around your
 * time (free time, Block it, focus, prep, the greeting, the widget) reads it this way. Pass { shown: true } to
 * also get events from calendars you only show; those carry shown: true and must never take your time.
 */
export async function calendarWhileAway(from: Date, to: Date, opts: { shown?: boolean } = {}): Promise<{ events: Away[]; source: "google" | "check-in" | "none" }> {
  if (to.getTime() - from.getTime() < 10 * 60_000) return { events: [], source: "none" };
  const f = from.getTime(), tt = to.getTime();
  const w = wideWindow();
  const sig = await prefsSig();
  const read = f >= w.from && tt <= w.to
    ? await load(`${w.key}|${sig}`, w.from, w.to, 2500)
    : await load(`${f}-${tt}|${sig}`, f, tt, 250);
  if (read?.ok) {
    // The same event on two calendars counts once, and busy if any calendar it's on is busy.
    const seen = new Set<string>();
    const events = read.slots.filter((x) => x.e > f && x.s < tt).map((x) => x.ev)
      .filter((e) => opts.shown || !e.shown)
      .sort((x, y) => x.start.getTime() - y.start.getTime() || Number(!!x.shown) - Number(!!y.shown)).filter((e) => {
        const k = `${e.title.toLowerCase()}|${e.start.getTime()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    return { events, source: "google" };
  }
  // Fallback: meetings the check-in already brought in (prep items) that fell inside the window.
  const rows = await sql()<{ title: string; start: string; location: string | null }[]>`
    select coalesce(context->'meeting'->>'title', title) as title, context->'meeting'->>'start' as start, context->'meeting'->>'location' as location
    from loops where user_id = ${USER_ID} and context->'meeting'->>'start' is not null
      and (context->'meeting'->>'start')::timestamptz between ${from} and ${to}
    order by (context->'meeting'->>'start')::timestamptz limit 10`.catch(() => []);
  const seen = new Set<string>();
  const events = rows.filter((r) => !seen.has(r.start + r.title) && seen.add(r.start + r.title))
    .map((r) => ({ title: r.title.replace(/^(prep|prepare)( for)?:?\s*/i, ""), start: new Date(r.start), end: null, location: r.location, allDay: false, kind: "meeting" as const }));
  return { events, source: events.length ? "check-in" : "none" };
}

const TZ = TZ_;
const t = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");

/** One event as a short phrase: "lunch with Dana at Tartine (12:30)". */
export function phrase(e: Away, withTime = true) {
  if (e.kind === "place") return `working from ${e.title}`;
  if (e.kind === "ooo") return `out of office${e.title && !/out of office|ooo/i.test(e.title) ? ` (${e.title})` : ""}`;
  const where = e.location && !/^https?:|zoom|meet\.google|teams|^\d/i.test(e.location) && !e.title.toLowerCase().includes(e.location.split(",")[0].toLowerCase()) ? ` at ${e.location.split(",")[0].trim()}` : "";
  return `${e.title}${where}${withTime && !e.allDay ? ` (${t(e.start)})` : ""}`;
}

/** A spoken sentence about the calendar while away, or "" when there was nothing on it. */
export function awaySentence(events: Away[], lead: string) {
  if (!events.length) return "";
  const places = [...new Set(events.filter((e) => e.kind === "place").map((e) => e.title))];
  const rest = events.filter((e) => e.kind !== "place");
  const shown = rest.slice(0, 3).map((e) => phrase(e));
  const more = rest.length - shown.length;
  const list = shown.length < 2 ? shown[0] : `${shown.slice(0, -1).join(", ")}${shown.length > 2 ? "," : ""} then ${shown[shown.length - 1]}`;
  const where = places.length ? `${lead}, you were working from ${places.slice(0, 2).join(" and ")}.` : "";
  const what = shown.length ? `${where ? "Your calendar had" : `${lead}, your calendar had`} ${list}${more ? `, plus ${more} more` : ""}.` : "";
  return [where, what].filter(Boolean).join(" ");
}
