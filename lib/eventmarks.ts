import { sql, USER_ID } from "./db";

/**
 * Calendar events that don't block Kevin (Paper Pa17 G, Dec 11). "Doesn't block me" keeps the row, faded,
 * and its time counts as free, so it gets Block it. "Hide it" leaves it out of Brief Me; the calendar keeps it.
 * Either can be for that one event or every time an event with that title shows up.
 */
export type EventMark = { title_key: string; title: string; start_at: Date | null; how: "free" | "hide" };

export const titleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Marks that can still matter: every-time rules, and one-off marks from the last two days on. */
export async function eventMarks(): Promise<EventMark[]> {
  return sql()<EventMark[]>`
    select title_key, title, start_at, how from event_marks
    where user_id = ${USER_ID} and (start_at is null or start_at > now() - interval '2 days')
    order by created_at desc limit 300`.catch(() => [] as EventMark[]);
}

/** The mark for one event: a mark on that very event first, else the every-time rule for its title. */
export function markOf(marks: EventMark[], title: string, start: number): { how: "free" | "hide"; every: boolean } | null {
  const k = titleKey(title);
  const one = marks.find((m) => m.title_key === k && m.start_at && Math.abs(new Date(m.start_at).getTime() - start) < 60_000);
  if (one) return { how: one.how, every: false };
  const every = marks.find((m) => m.title_key === k && !m.start_at);
  return every ? { how: every.how, every: true } : null;
}

/** Set (or clear, with how = null) the mark on an event, for that one or every time. */
export async function setEventMark(m: { title: string; start: number; how: "free" | "hide" | null; every: boolean }) {
  const db = sql();
  const k = titleKey(m.title);
  if (!k) return { ok: false as const };
  // One mark per event, and an every-time rule replaces the one-offs for that title.
  await db`delete from event_marks where user_id = ${USER_ID} and title_key = ${k}
    and (start_at is null or ${m.every} or abs(extract(epoch from start_at) - ${m.start / 1000}) < 60)`;
  if (m.how) {
    await db`insert into event_marks (user_id, title_key, title, start_at, how)
      values (${USER_ID}, ${k}, ${m.title.slice(0, 200)}, ${m.every ? null : new Date(m.start)}, ${m.how})`;
  }
  return { ok: true as const };
}
