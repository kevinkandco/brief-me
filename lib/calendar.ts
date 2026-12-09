import { sql, USER_ID } from "./db";
import { accessToken, gmailAccounts } from "./gmail";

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
};

type Attendee = { self?: boolean; resource?: boolean; responseStatus?: string; email?: string; displayName?: string };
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
  status?: string; summary?: string; location?: string; eventType?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  attendees?: Attendee[];
  workingLocationProperties?: { type?: string; homeOffice?: unknown; officeLocation?: { label?: string }; customLocation?: { label?: string } };
};

export async function calendarWhileAway(from: Date, to: Date): Promise<{ events: Away[]; source: "google" | "check-in" | "none" }> {
  if (to.getTime() - from.getTime() < 10 * 60_000) return { events: [], source: "none" };
  const accounts = (await gmailAccounts().catch(() => [])).filter((a) => a.canCalendar);
  if (accounts.length) {
    const all: Away[] = [];
    let ok = false;
    for (const a of accounts) {
      try {
        const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "25" });
        const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${q}`, { headers: { Authorization: `Bearer ${await accessToken(a.acct)}` } });
        if (!res.ok) continue;
        ok = true;
        const j = (await res.json()) as { items?: GEvent[] };
        for (const e of j.items ?? []) {
          if (e.status === "cancelled" || e.eventType === "focusTime") continue;
          if (e.attendees?.some((x) => x.self && x.responseStatus === "declined")) continue;
          const allDay = !e.start?.dateTime;
          const start = new Date(e.start?.dateTime ?? `${e.start?.date}T00:00:00`);
          const end = e.end?.dateTime || e.end?.date ? new Date(e.end?.dateTime ?? `${e.end?.date}T00:00:00`) : null;
          if (e.eventType === "workingLocation") {
            const w = e.workingLocationProperties;
            const where = w?.type === "homeOffice" ? "home" : w?.officeLocation?.label ?? w?.customLocation?.label ?? null;
            if (where) all.push({ title: where, start, end, location: where, allDay, kind: "place" });
            continue;
          }
          const title = (e.summary ?? "").trim();
          if (!title) continue;
          const meeting = (e.attendees?.length ?? 0) > 1;
          const people = [...new Set((e.attendees ?? []).filter((x) => !x.self && !x.resource && x.responseStatus !== "declined").map(firstName).filter((x): x is string => !!x))];
          all.push({ title, start, end, location: e.location?.split("\n")[0].trim() || null, allDay, kind: e.eventType === "outOfOffice" ? "ooo" : meeting ? "meeting" : "event", people });
        }
      } catch {}
    }
    if (ok) {
      // The same event on two calendars counts once.
      const seen = new Set<string>();
      const events = all.sort((x, y) => x.start.getTime() - y.start.getTime()).filter((e) => {
        const k = `${e.title.toLowerCase()}|${e.start.getTime()}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      return { events, source: "google" };
    }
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

const TZ = "America/Los_Angeles";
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
