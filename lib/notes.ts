import { sql, USER_ID } from "./db";
import { capture } from "./firewall";
import { laAt } from "./notewhen";

/**
 * Notes from Focus and Away (Paper Pb1K). Saving one goes through the same capture path as the widget, Siri and the
 * Ask box: it becomes a loop the check-in files in your task tool. On top of that it keeps *when* to show it again,
 * which Start here (and Rest of today, for a set time) read once the mode is over. Nothing here interrupts.
 */

const TZ = "America/Los_Angeles";
const clock = (d: Date | string | number) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "");

export async function saveNote(text: string, via: string, at: string | null, line: string | null) {
  const v = ["focus", "away", "offline", "vacation"].includes(via) ? via : "focus";
  const r = await capture(text, v, at);
  if (!r.ok) return r;
  if (line) await setNoteWhen(r.id, at, line);
  return r;
}

export async function setNoteWhen(id: string, at: string | null, line: string) {
  const when = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null;
  await sql()`update loops set context = jsonb_set(jsonb_set(coalesce(context, '{}'::jsonb), '{captured,when}', coalesce(to_jsonb(${when}::text), 'null'::jsonb)),
             '{captured,when_line}', to_jsonb(${line.slice(0, 120)}::text))
           where id = ${id} and user_id = ${USER_ID} and source = 'capture'`.catch(() => null);
}

/** Undo within a few seconds: the note never happened (if the check-in already filed it, it closes there next run). */
export async function undoNote(id: string) {
  await sql()`update loops set status = 'dropped', closed_at = now(), closed_reason = 'Undone right after noting it'
              where id = ${id} and user_id = ${USER_ID} and source = 'capture'`.catch(() => null);
}

/** "Do it in this block": it joins this Focus as one of yours instead of waiting for later. */
export async function noteToBlock(id: string) {
  const db = sql();
  const [l] = await db<{ title: string }[]>`select title from loops where id = ${id} and user_id = ${USER_ID} and source = 'capture'`.catch(() => []);
  if (!l) return { ok: false as const };
  const { addOwn } = await import("./modes");
  await addOwn(l.title);
  await db`update loops set status = 'dropped', closed_at = now(), closed_reason = 'Moved into Focus as one of yours' where id = ${id}`.catch(() => null);
  return { ok: true as const, title: l.title };
}

export type Noted = { id: string; title: string; at: Date; when: Date | null; via: string; line: string | null; filed: string | null };

/** Open notes from the last 3 days that came from a guard screen or anywhere else you said something. */
export async function openNotes(): Promise<Noted[]> {
  const rows = await sql()<{ id: string; title: string; context: { captured?: { at?: string; when?: string | null; via?: string; when_line?: string }; filed?: { tool?: string } } | null }[]>`
    select id, title, context from loops
    where user_id = ${USER_ID} and source = 'capture' and status = 'open'
      and coalesce((context->'captured'->>'at')::timestamptz, first_seen_at) > now() - interval '3 days'
    order by first_seen_at desc limit 20`.catch(() => []);
  return rows.map((r) => {
    const c = r.context?.captured ?? {};
    const when = c.when && !Number.isNaN(Date.parse(c.when)) ? new Date(c.when) : null;
    return { id: r.id, title: r.title, at: new Date(c.at ?? Date.now()), when, via: c.via ?? "app", line: c.when_line ?? null, filed: r.context?.filed?.tool ?? null };
  });
}

const VIA: Record<string, string> = { focus: "Focus", away: "Away", offline: "Away", vacation: "Vacation" };

/** Notes due now (or with no time) for Start here, plus the ones set for later today for Rest of today. */
export function splitNotes(notes: Noted[], now: number) {
  const endOfDay = laAt(new Date(now).toLocaleDateString("en-CA", { timeZone: TZ }), 23, 59);
  const due = notes.filter((n) => !n.when || n.when.getTime() <= now + 15 * 60_000);
  const later = notes.filter((n) => n.when && n.when.getTime() > now + 15 * 60_000 && n.when.getTime() <= endOfDay);
  return { due, later };
}

export function notedEyebrow(n: Noted, now: number) {
  const sameDay = new Date(n.at).toLocaleDateString("en-CA", { timeZone: TZ }) === new Date(now).toLocaleDateString("en-CA", { timeZone: TZ });
  const when = sameDay ? clock(n.at) : new Date(n.at).toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  return VIA[n.via] ? `Noted in ${VIA[n.via]} · ${when}` : `You noted it · ${when}`;
}
export function notedReason(n: Noted) {
  const before = n.line?.match(/before (?:your )?(.+?)\.?$/i)?.[1];
  // Where and when already sit in the eyebrow; only say something new here.
  return before ? `You wanted it before ${before}.` : null;
}
export function notedChips(n: Noted) {
  // Where it's saved, named like the app ("Sunsama"), not the raw source id.
  return n.filed ? [{ label: `In ${n.filed.replace(/^\w/, (c) => c.toUpperCase())}` }] : [];
}
