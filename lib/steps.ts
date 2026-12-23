import { sql, USER_ID } from "./db";
import { accessToken } from "./gmail";
import { calendarWriters } from "./blocks";
import { forgetCalendar } from "./calendar";
import { setPlan } from "./checkback";
import { pickedAt } from "./comesback";
import { capture } from "./firewall";
import { slotLine, type Hold } from "./plan";
import type { Step, StepResult } from "./plantypes";

/**
 * The steps next to a reply (Paper Pa2C, "When you send"): calendar holds, an event, a task, a job for Claude, and
 * when to bring it back. They run once, after Kevin's Send went through or when he presses Do it, and only the ones
 * he saw ticked. Every result says what happened, including when it didn't.
 */

const TZ = "America/Los_Angeles";
const calUrl = (cal: string, id = "") => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;

async function putEvents(s: Step, who: string | null): Promise<Hold[]> {
  const all = await calendarWriters();
  // A hold blocks time on every calendar he keeps busy; an agreed event goes on one, so he sees it once.
  const where = s.kind === "event" ? all.slice(0, 1) : all;
  if (!where.length) throw new Error("Google hasn't let me add events yet. Connect it again in Settings");
  const made: Hold[] = [];
  const undo = () => Promise.all(made.flatMap((h) => h.events).map((e) => dropEvent(e).catch(() => null)));
  for (const slot of s.slots ?? []) {
    if (Date.parse(slot.end) < Date.now()) continue;
    const hold: Hold = { ...slot, events: [] };
    made.push(hold);
    for (const { acct, cal } of where) {
      const res = await fetch(calUrl(cal), {
        method: "POST", headers: { Authorization: `Bearer ${await accessToken(acct)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: `${s.kind === "hold" ? "Hold: " : ""}${s.title ?? (who ? `Call with ${who}` : "Call")}`,
          description: s.kind === "hold" ? "Held by Brief Me while you wait for an answer. Delete it any time." : s.detail ?? "Added by Brief Me when you sent your reply.",
          start: { dateTime: slot.start, timeZone: TZ }, end: { dateTime: slot.end, timeZone: TZ },
          transparency: "opaque", extendedProperties: { private: { briefme: s.kind } },
        }),
      });
      if (!res.ok) { await undo(); forgetCalendar(); throw new Error(`Google Calendar said no (${res.status})`); }
      hold.events.push({ acct, cal, id: ((await res.json()) as { id: string }).id });
    }
  }
  forgetCalendar();
  if (!made.length) throw new Error("That time has passed");
  return made;
}

async function dropEvent(e: { acct: string; cal: string; id: string }) {
  const res = await fetch(calUrl(e.cal, e.id), { method: "DELETE", headers: { Authorization: `Bearer ${await accessToken(e.acct)}` } });
  // Already gone is what we wanted.
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(`Google Calendar said no (${res.status})`);
}

/** Give Claude the job now. It gets its own item, tucked away until there's a result. */
export async function handToClaude(title: string, detail: string | null, fromLoop: string): Promise<{ ok: boolean; error?: string }> {
  const db = sql();
  const [src] = await db<{ title: string; summary: string | null; source: string | null; source_url: string | null; counterparty: string | null }[]>`
    select title, summary, source, source_url, counterparty from loops where id = ${fromLoop} and user_id = ${USER_ID}`;
  const summary = [detail, src ? `This came out of: ${src.title}${src.counterparty ? ` (${src.counterparty})` : ""}. ${src.summary ?? ""}` : null].filter(Boolean).join("\n\n").slice(0, 4000);
  const [row] = await db<{ id: string }[]>`
    insert into loops (user_id, dedupe_key, kind, title, why, summary, source, source_url, urgency, status, snooze_until, context)
    values (${USER_ID}, ${`triage:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`}, 'you_owe', ${title.slice(0, 200)}, 'You handed this to Claude from triage', ${summary}, 'capture', ${src?.source_url ?? null},
      'later', 'snoozed', now() + interval '30 days', ${db.json({ from_item: fromLoop })}) returning id`;
  const { planHandoff, startHandoff } = await import("./handoff");
  const p = await planHandoff(row.id).catch((e) => ({ ok: false as const, error: (e as Error).message }));
  const s = p.ok ? await startHandoff(p.id) : null;
  if (s?.ok) return { ok: true };
  await db`delete from loops where id = ${row.id} and user_id = ${USER_ID}`.catch(() => null);
  return { ok: false, error: p.ok ? "It didn't start" : p.error };
}

async function runOne(loopId: string, s: Step, who: string | null, holds: Hold[]): Promise<{ line: string; holds?: Hold[] }> {
  switch (s.kind) {
    case "hold": case "event": {
      const made = await putEvents(s, who);
      return { line: s.kind === "event" ? `On your calendar: ${s.title ?? slotLine(made[0])}` : made.length === 1 ? "Time held on your calendar" : `${made.length} times held on your calendar`, holds: s.kind === "hold" ? [...holds, ...made] : holds };
    }
    case "release": {
      const drop = holds.filter((h) => s.slots?.some((x) => x.start === h.start));
      for (const e of drop.flatMap((h) => h.events)) await dropEvent(e);
      forgetCalendar();
      return { line: drop.length === 1 ? "Hold taken off your calendar" : "Holds taken off your calendar", holds: holds.filter((h) => !drop.includes(h)) };
    }
    case "back": {
      const r = await setPlan(loopId, { at: pickedAt(s.day!) });
      if (!r.ok) throw new Error(r.error);
      return { line: `Back ${new Date(`${s.day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })} if it's quiet` };
    }
    case "task": {
      const r = await capture([s.title, s.detail].filter(Boolean).join(". ") + (s.day ? ` (due ${s.day})` : ""), "triage", s.day ? pickedAt(s.day) : null);
      if (!r.ok) throw new Error(r.error);
      return { line: "Task saved" };
    }
    case "claude": {
      const r = await handToClaude(s.title ?? "Do this", s.detail ?? null, loopId);
      if (!r.ok) throw new Error(r.error);
      return { line: "Claude has the job" };
    }
  }
}

/** Run the steps Kevin saw. Each is claimed first, so a double tap or a retry can't add two holds. */
export async function runSteps(loopId: string, steps: Step[]): Promise<StepResult[]> {
  const db = sql();
  const [row] = await db<{ counterparty: string | null }[]>`select counterparty from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row) return [];
  await db`insert into item_plans (loop_id, user_id) values (${loopId}, ${USER_ID}) on conflict do nothing`;
  const who = row?.counterparty?.replace(/\s*[<(].*$/, "").replace(/"/g, "").trim().split(/\s+/)[0] || null;
  const out: StepResult[] = [];
  for (const s of steps.slice(0, 12)) {
    const { id } = s;
    const [mine] = await db<{ holds: Hold[] }[]>`update item_plans set ran = array_append(ran, ${id}) where loop_id = ${loopId} and not (${id} = any(ran)) returning holds`;
    if (!mine) continue;
    try {
      const r = await runOne(loopId, s, who, mine.holds ?? []);
      if (r.holds) await db`update item_plans set holds = ${db.json(r.holds as never)} where loop_id = ${loopId}`;
      out.push({ id, ok: true, line: r.line });
    } catch (e) {
      await db`update item_plans set ran = array_remove(ran, ${id}) where loop_id = ${loopId}`.catch(() => null);
      console.error("step", s.kind, (e as Error).message);
      out.push({ id, ok: false, line: `Didn't happen: ${s.label}. ${(e as Error).message.replace(/\.$/, "")}.` });
    }
  }
  return out;
}

/** Send later: the steps wait for the email. */
export async function armSteps(loopId: string, steps: Step[]) {
  const db = sql();
  await db`insert into item_plans (loop_id, user_id, armed) values (${loopId}, ${USER_ID}, ${db.json(steps as never)}) on conflict (loop_id) do update set armed = excluded.armed`;
}
/** A scheduled email went out: run what was waiting on it. A step that fails is said on the item, since nobody's watching. */
export async function runArmed(loopId: string) {
  const db = sql();
  const [p] = await db<{ armed: Step[] }[]>`select armed from item_plans where loop_id = ${loopId} and user_id = ${USER_ID}`;
  if (!p?.armed.length) return;
  await armSteps(loopId, []);
  const bad = (await runSteps(loopId, p.armed)).filter((r) => !r.ok);
  if (bad.length) await db`update loops set context = coalesce(context, '{}'::jsonb) || ${db.json({ change: `Your email went out. ${bad.map((b) => b.line).join(" ")}`, change_at: new Date().toISOString() })}, kind = 'you_owe', status = 'open', snooze_until = null where id = ${loopId} and user_id = ${USER_ID}`;
}
