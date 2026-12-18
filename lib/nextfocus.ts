import { sql, USER_ID } from "./db";

/**
 * Next focus (Paper "Save for next Focus (Dec 18)", Pb1U). In triage, Kevin marks something he wants to do in his
 * next focus (button or F). It leaves triage and Needs you right away, and it is held, not done: it shows up first
 * when that focus starts, on home's focus row before then, and at the end of triage.
 *
 * No new table. A mark is the loop itself:
 *   status 'snoozed', snooze_until two weeks out (a safety net: it comes back to triage if nothing else happens),
 *   context.next_focus = { at, order, target, file, minutes }
 * target: null = whichever focus comes first; an ISO time = a focus starting at or after it.
 * A mark that sat through a focus without being done goes up first in the next one. After two (or one, if Settings
 * › Focus says so) it goes back to triage with a question, instead of riding along forever.
 */

export type FocusPrefs = {
  /** "any": the next focus on the calendar, or one you start. "calendar": only focus blocks on the calendar. */
  next: "any" | "calendar";
  /** Marked things go before or after the picks in the focus. */
  order: "first" | "after";
  /** No focus planned: suggest a block on home, or just wait for the next focus. */
  none: "suggest" | "wait";
  /** Not done when the focus ends: up first in the next one, or back to triage. */
  carry: "next" | "triage";
  /** Also put it on today in the task tool (Sunsama for Kevin), with a link back. The check-in files it. */
  task_tool: boolean;
};
export const FOCUS_PREFS: FocusPrefs = { next: "any", order: "first", none: "suggest", carry: "next", task_tool: true };
export function focusPrefs(raw: Partial<FocusPrefs> | null | undefined): FocusPrefs {
  const r = raw ?? {};
  return {
    next: r.next === "calendar" ? "calendar" : "any",
    order: r.order === "after" ? "after" : "first",
    none: r.none === "wait" ? "wait" : "suggest",
    carry: r.carry === "triage" ? "triage" : "next",
    task_tool: r.task_tool !== false,
  };
}
export async function loadFocusPrefs(): Promise<FocusPrefs> {
  const [r] = await sql()<{ focus_prefs: Partial<FocusPrefs> | null }[]>`select focus_prefs from profiles where user_id = ${USER_ID}`.catch(() => []);
  return focusPrefs(r?.focus_prefs);
}
export async function saveFocusPrefs(p: FocusPrefs) {
  const db = sql();
  await db`update profiles set focus_prefs = ${db.json(p as never)} where user_id = ${USER_ID}`;
}

export type NextMark = { at: string; order: number; target: string | null; file?: boolean; minutes?: number | null; rolled?: number };
export type Marked = { id: string; title: string; source: string | null; url: string | null; minutes: number; target: string | null; order: number; rolled: number; at: string };

const TZ = "America/Los_Angeles";
/** "2:00", "11:30": the focus's start, the way Kevin says it. */
export const focusClock = (d: Date | string | number) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(/ (AM|PM)$/, "");
const SOURCE: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", sunsama: "Sunsama", missive: "Missive", calendar: "Calendar", gcal: "Calendar", claude: "Claude", capture: "You said", github: "GitHub", linear: "Linear" };
const srcName = (s: string | null) => (s ? SOURCE[s.toLowerCase()] ?? s[0].toUpperCase() + s.slice(1) : null);

/** A rough size for one thing: what the check-in or task tool said, else a guess from what it is. */
export function guessMinutes(l: { source: string | null; draft_text?: string | null; context?: Record<string, unknown> | null }): number {
  const c = (l.context ?? {}) as { minutes?: number; task?: { minutes?: number; minutes_planned?: number }; next_focus?: { minutes?: number } };
  const said = c.next_focus?.minutes ?? c.minutes ?? c.task?.minutes_planned ?? c.task?.minutes;
  if (typeof said === "number" && said > 0) return Math.round(said);
  if (l.draft_text) return 5;
  if (/^(slack|missive)$/i.test(l.source ?? "")) return 10;
  return 15;
}

// ---- Which focus is "next" --------------------------------------------------------------------------------

export type FocusSlot = { start: string; end: string; label: string; minutes: number; id: string | null; running: boolean };

/** Focus blocks coming up (or running now) over the next week, from the blocks Brief Me holds, plus a focus that's on. */
export async function focusSlots(now = new Date(), manual = true): Promise<FocusSlot[]> {
  const rows = await sql()<{ id: string; starts_at: Date; ends_at: Date }[]>`
    select id, starts_at, ends_at from blocks
    where user_id = ${USER_ID} and cancelled_at is null and mode = 'focus' and ends_at > ${now} and starts_at < ${new Date(now.getTime() + 8 * 86_400_000)}
    order by starts_at limit 12`.catch(() => []);
  const [on] = !manual ? [] : await sql()<{ started_at: Date; planned_until: Date | null }[]>`
    select started_at, planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null and mode = 'focus'
      and (planned_until is null or planned_until > now()) order by started_at desc limit 1`.catch(() => []);
  const out: FocusSlot[] = [];
  if (on) {
    const end = on.planned_until ? new Date(on.planned_until) : new Date(now.getTime() + 3600_000);
    out.push({ start: new Date(on.started_at).toISOString(), end: end.toISOString(), label: "this focus", minutes: Math.max(0, Math.round((end.getTime() - now.getTime()) / 60_000)), id: null, running: true });
  }
  for (const r of rows) {
    const s = new Date(r.starts_at), e = new Date(r.ends_at);
    if (on && s.getTime() <= now.getTime()) continue; // the running block is the focus that's on
    out.push({ start: s.toISOString(), end: e.toISOString(), label: slotLabel(s, now), minutes: Math.round((e.getTime() - s.getTime()) / 60_000), id: r.id, running: false });
  }
  return out;
}

/** "2:00 focus", "Monday's 9:30 focus". */
export function slotLabel(start: Date, now = new Date()): string {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
  if (day(start) === day(now)) return `${focusClock(start)} focus`;
  if (day(start) === day(new Date(now.getTime() + 86_400_000))) return `tomorrow's ${focusClock(start)} focus`;
  return `${start.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ })}'s ${focusClock(start)} focus`;
}

/** The focus a mark lands in: the first slot at or after its target. Null = whenever you next start one. */
export function slotFor(target: string | null, slots: FocusSlot[]): FocusSlot | null {
  const t = target ? new Date(target).getTime() - 5 * 60_000 : -Infinity;
  return slots.find((s) => new Date(s.start).getTime() >= t || (s.running && !target)) ?? null;
}

// ---- Marks ----------------------------------------------------------------------------------------------

/** Mark one item for the next focus (or a later one). Returns the focus it landed in, for the line under triage. */
export async function markNextFocus(loopId: string, target: string | null = null, via: "app" | "claude" = "app") {
  const db = sql();
  const [item] = await db<{ id: string; title: string; source: string | null; draft_text: string | null; context: Record<string, unknown> | null; kind: string; urgency: string; why: string | null; counterparty: string | null; briefs_seen: number; first_seen_at: Date }[]>`
    select id, title, source, draft_text, context, kind, urgency, why, counterparty, briefs_seen, first_seen_at from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!item) return { ok: false as const, error: "No such item" };
  const prefs = await loadFocusPrefs();
  const [mx] = await db<{ n: number | null }[]>`
    select max((context->'next_focus'->>'order')::int) as n from loops where user_id = ${USER_ID} and status = 'snoozed' and context ? 'next_focus'`.catch(() => [{ n: 0 }]);
  const mark: NextMark = { at: new Date().toISOString(), order: (mx?.n ?? 0) + 1, target, file: prefs.task_tool, minutes: guessMinutes(item), rolled: 0 };
  await db`update loops set status = 'snoozed', snooze_until = now() + interval '14 days',
    context = coalesce(context, '{}'::jsonb) || ${db.json({ next_focus: mark } as never)} where id = ${loopId} and user_id = ${USER_ID}`;
  const snapshot = { kind: item.kind, urgency: item.urgency, title: item.title, why: item.why, counterparty: item.counterparty, source: item.source, had_draft: !!item.draft_text, briefs_seen: item.briefs_seen, target };
  await db`insert into actions (user_id, loop_id, action, via, snapshot) values (${USER_ID}, ${loopId}, 'next_focus', ${via}, ${db.json(snapshot as never)})`.catch(() => null);
  const slot = slotFor(target, await focusSlots(new Date(), prefs.next === "any"));
  return { ok: true as const, label: slot?.label ?? null, minutes: mark.minutes ?? 15 };
}

/** Move a mark to another focus without unmarking it. */
export async function retargetMark(loopId: string, target: string | null) {
  const db = sql();
  await db`update loops set context = jsonb_set(context, '{next_focus,target}', ${target ? db.json(target as never) : db.json(null as never)})
    where id = ${loopId} and user_id = ${USER_ID} and context ? 'next_focus'`;
  const slot = slotFor(target, await focusSlots(new Date(), (await loadFocusPrefs()).next === "any"));
  return { ok: true as const, label: slot?.label ?? null };
}

/** Undo, or × at the end of triage: back in triage, as it was. */
export async function unmark(loopId: string) {
  await sql()`update loops set status = 'open', snooze_until = null, context = context - 'next_focus'
    where id = ${loopId} and user_id = ${USER_ID} and context ? 'next_focus' and status = 'snoozed'`;
  return { ok: true as const };
}

/** Drag to reorder: the order the ids come in is the order they come up in the focus. */
export async function reorderMarks(ids: string[]) {
  const db = sql();
  let i = 1;
  for (const id of ids.slice(0, 40)) {
    await db`update loops set context = jsonb_set(context, '{next_focus,order}', to_jsonb(${i}::int)) where id = ${id} and user_id = ${USER_ID} and context ? 'next_focus'`.catch(() => null);
    i++;
  }
  return { ok: true as const };
}

/**
 * Everything marked and still waiting, in order. Settles first: a mark that sat through ended focus sessions without
 * being done counts them (rolled), and past the limit it goes back to triage with a question.
 */
export async function marked(): Promise<Marked[]> {
  const db = sql();
  const rows = await db<{ id: string; title: string; source: string | null; source_url: string | null; draft_text: string | null; context: Record<string, unknown> & { next_focus: NextMark } }[]>`
    select id, title, source, source_url, draft_text, context from loops
    where user_id = ${USER_ID} and status = 'snoozed' and context ? 'next_focus' and snooze_until > now()
    order by (context->'next_focus'->>'order')::int nulls last, first_seen_at limit 40`.catch(() => []);
  if (!rows.length) return [];
  const prefs = await loadFocusPrefs();
  // Only focus that counts as "next focus": any (default), or just the blocks on the calendar.
  const ended = (await db<{ started_at: Date; ended_at: Date; block: boolean }[]>`
    select s.started_at, s.ended_at, exists (select 1 from blocks b where b.user_id = s.user_id and b.mode = 'focus' and b.started_at is not null
        and abs(extract(epoch from (b.started_at - s.started_at))) < 180) as block
    from away_sessions s where s.user_id = ${USER_ID} and s.mode = 'focus' and s.ended_at is not null
      and s.ended_at > now() - interval '15 days' and s.ended_at - s.started_at > interval '10 minutes' order by s.started_at`.catch(() => []))
    .filter((s) => prefs.next === "any" || s.block);
  const limit = prefs.carry === "triage" ? 1 : 2;
  const out: Marked[] = [];
  for (const r of rows) {
    const m = r.context.next_focus;
    const from = Math.max(new Date(m.at).getTime(), m.target ? new Date(m.target).getTime() - 5 * 60_000 : 0);
    const sat = ended.filter((s) => new Date(s.started_at).getTime() >= from).length;
    if (sat >= limit) {
      // Rode along through the focus (or two) without getting done: ask instead of carrying it again.
      const why = sat === 1 ? "You marked this for a focus and it didn't happen. Still want it?" : `You marked this for focus, and it rolled over ${sat} times. Still matters?`;
      await db`update loops set status = 'open', snooze_until = null, urgency = case when urgency = 'later' then 'today' else urgency end,
        why = ${why}, context = (context - 'next_focus') || ${db.json({ rolled_from_focus: sat } as never)} where id = ${r.id}`.catch(() => null);
      continue;
    }
    out.push({ id: r.id, title: r.title, source: srcName(r.source), url: r.source_url, minutes: guessMinutes(r), target: m.target ?? null, order: m.order ?? 0, rolled: sat, at: m.at });
  }
  // Rolled ones go up first: they've waited longest.
  return out.sort((a, b) => b.rolled - a.rolled || a.order - b.order);
}

/** Marks that belong in a focus starting at `start` (or the one that's on): no target, or a target at or before it. */
export function marksFor(all: Marked[], start: Date | string): Marked[] {
  const s = new Date(start).getTime() + 5 * 60_000;
  return all.filter((m) => !m.target || new Date(m.target).getTime() <= s);
}

/** What triage needs to say where a mark goes and offer other focuses (Change ▾). */
export type NextFocusInfo = {
  /** "2:00 focus", or null when no focus is planned ("next time you focus"). */
  label: string | null;
  minutes: number | null;
  options: { label: string; sub: string; target: string | null }[];
  /** Already marked before this triage, so the end of triage lists them too. */
  marked: { id: string; title: string; source: string | null; minutes: number }[];
};

export async function nextFocusInfo(now = new Date()): Promise<NextFocusInfo> {
  const prefs = await loadFocusPrefs();
  const [slots, all] = await Promise.all([focusSlots(now, prefs.next === "any"), marked().catch(() => [])]);
  const first = slots[0] ?? null;
  const later = slots.slice(1);
  const today = (d: string) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }) === now.toLocaleDateString("en-CA", { timeZone: TZ });
  const options: NextFocusInfo["options"] = [];
  options.push(first
    ? { label: `Next focus · ${first.running ? "the one you're in" : `${focusClock(first.start)} to ${focusClock(first.end)}`}`, sub: first.running ? "Up first after what you're on." : "On your calendar. Up first, before your picks.", target: null }
    : { label: "Next time you focus", sub: prefs.none === "suggest" ? "Nothing's planned. I'll suggest a block on home." : "Up first whenever you start one.", target: null });
  const after = later.find((s) => today(s.start));
  if (after) options.push({ label: `The one after · ${focusClock(after.start)}`, sub: `${after.minutes} min of focus`, target: after.start });
  const nextDay = later.find((s) => !today(s.start));
  if (nextDay) options.push({ label: `${new Date(nextDay.start).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ })}'s first focus · ${focusClock(nextDay.start)}`, sub: `${nextDay.minutes} min of focus`, target: nextDay.start });
  const mine = first ? marksFor(all, first.start) : all;
  return {
    label: first ? first.label : null,
    minutes: first ? first.minutes : null,
    options,
    marked: mine.map((m) => ({ id: m.id, title: m.title, source: m.source, minutes: m.minutes })),
  };
}

/** Marks you finished since `since` (this focus), for the Done list. */
export async function doneMarksSince(since: Date): Promise<Marked[]> {
  const rows = await sql()<{ id: string; title: string; source: string | null; source_url: string | null; draft_text: string | null; context: Record<string, unknown> & { next_focus: NextMark } }[]>`
    select id, title, source, source_url, draft_text, context from loops
    where user_id = ${USER_ID} and status = 'closed' and context ? 'next_focus' and closed_at >= ${since}
    order by closed_at limit 20`.catch(() => []);
  return rows.map((r) => ({ id: r.id, title: r.title, source: srcName(r.source), url: r.source_url, minutes: guessMinutes(r), target: r.context.next_focus?.target ?? null, order: r.context.next_focus?.order ?? 0, rolled: 0, at: r.context.next_focus?.at ?? "" }));
}
