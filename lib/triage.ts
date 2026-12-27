import { waitingTitle } from "./waiting";
import { sql, USER_ID, type Loop } from "./db";
import { due, sentQuietly, setPlan, waitAgain } from "./checkback";
import { hasDate, type Check, type Said } from "./comesback";

/**
 * One triage engine for every surface (app, Claude, phone). Every action is stored with a snapshot of
 * what Brief Me believed when it surfaced the item, so it doubles as training and eval data, and every
 * correction can become a lesson the next run reads first.
 */

export const ACTIONS = ["done", "snooze", "not_important", "dismiss", "not_mine", "approve_draft", "keep", "reopen", "should_interrupt", "waiting"] as const;
export type TriageAction = (typeof ACTIONS)[number];
export type Via = "app" | "claude" | "phone" | "auto";
export const SNOOZES = ["later_today", "tonight", "tomorrow", "weekend", "next_week"] as const;
export type Snooze = (typeof SNOOZES)[number];

export type QueueItem = Loop & { summary: string | null; draft_text: string | null; draft_url: string | null; category: string | null; snooze_until: Date | null };

export type Lesson = { id: string; rule: string; kind: string; source: string; created_at: Date };

const TZ = "America/Los_Angeles";

/** A Date for a wall-clock time in Kevin's time zone, `days` days from today. */
function ptAt(days: number, hour: number): Date {
  const now = new Date();
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", minute: "2-digit" })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  const offset = asUtc - Math.floor(now.getTime() / 60000) * 60000; // PT minus UTC, in ms
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day + days, hour, 0) - offset);
}

export function snoozeUntil(s: Snooze | string): Date {
  if (s === "later_today") return new Date(Date.now() + 3 * 3600_000);
  if (s === "tonight" || s === "evening") {
    const six = ptAt(0, 18);
    return six.getTime() > Date.now() + 30 * 60000 ? six : new Date(Date.now() + 3 * 3600_000);
  }
  if (s === "tomorrow") return ptAt(1, 9);
  if (s === "weekend") {
    const dow = new Date(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())).getDay();
    return ptAt(dow === 6 ? 7 : 6 - dow, 10);
  }
  if (s === "next_week") {
    const dow = new Date(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())).getDay();
    return ptAt(((8 - dow) % 7) || 7, 9);
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error(`Unknown snooze "${s}". Use later_today, tonight, tomorrow, weekend, next_week or an ISO time.`);
  return d;
}

export const SNOOZE_LABEL: Record<Snooze, string> = { later_today: "In 3 hours", tonight: "Tonight, 6 PM", tomorrow: "Tomorrow, 9 AM", weekend: "Saturday, 10 AM", next_week: "Monday, 9 AM" };

/** Items that need the user, most urgent first. Snoozed items come back when their time passes. */
export async function getQueue(limit = 30): Promise<QueueItem[]> {
  return sql()<QueueItem[]>`
    select * from loops
    where user_id = ${USER_ID}
      and ((kind <> 'they_owe' and (status = 'open' or (status = 'snoozed' and snooze_until <= now())))
        -- Something you're waiting on whose date has come (lib/checkback.ts).
        or ${due()})
      -- A sign-in code or link that has stopped working is no use to anyone: it leaves the brief.
      and not (coalesce(context->>'otp', '') = 'true' and coalesce(context->>'expires_at', '') ~ '^\d{4}-' and (context->>'expires_at')::timestamptz < now())
      -- Claude has it: it's in Waiting on until the work is back. A day without an end, or a Mac that's off, brings it back here.
      and not exists (select 1 from dispatches d where d.loop_id = loops.id and d.plan->'back' is not null
        and (d.status = 'running' or (d.status = 'queued' and coalesce(d.plan->'place'->>'runs', 'cloud') <> 'mac'))
        and coalesce(d.started_at, d.created_at) > now() - interval '24 hours')
    order by case when context->'focus'->>'rank' is null then 1
                  when coalesce(context->'focus'->>'at', '') !~ '^\d{4}-\d{2}-\d{2}T' then 1
                  when (context->'focus'->>'at')::timestamptz > now() - interval '24 hours' then 0 else 1 end,
             case when ${due()} then 1 when urgency = 'now' then 0 when urgency = 'today' then 1 else 2 end,
             due_at nulls last, first_seen_at
    limit ${limit}`;
}

export async function getWaiting(limit = 20): Promise<QueueItem[]> {
  return sql()<QueueItem[]>`
    select * from loops where user_id = ${USER_ID} and status in ('open','waiting') and kind = 'they_owe'
    order by first_seen_at limit ${limit}`;
}

export async function getItem(id: string): Promise<QueueItem | null> {
  const [row] = await sql()<QueueItem[]>`select * from loops where id = ${id} and user_id = ${USER_ID}`;
  return row ?? null;
}

export async function getLessons(): Promise<Lesson[]> {
  return sql()<Lesson[]>`select id, rule, kind, source, created_at from lessons where user_id = ${USER_ID} and active order by created_at desc limit 100`;
}

export async function addLesson(rule: string, kind = "other", source = "user", loopId: string | null = null) {
  const [row] = await sql()<{ id: string }[]>`
    insert into lessons (user_id, rule, kind, source, loop_id) values (${USER_ID}, ${rule.trim()}, ${kind}, ${source}, ${loopId})
    returning id`;
  return row.id;
}

export async function forgetLesson(id: string) {
  await sql()`update lessons set active = false where id = ${id} and user_id = ${USER_ID}`;
}

export type ActionResult = { ok: boolean; loop_id: string; action: TriageAction; title?: string; snoozed_until?: string; lesson_id?: string; error?: string };

export async function applyAction(
  loopId: string,
  action: TriageAction,
  via: Via,
  opts: { note?: string | null; snooze?: string | null; lesson?: string | null; missiveDone?: boolean } = {}
): Promise<ActionResult> {
  const db = sql();
  const item = await getItem(loopId);
  if (!item) return { ok: false, loop_id: loopId, action, error: "No such item" };
  const note = opts.note?.trim() || null;
  const who = via === "claude" ? "in Claude" : via === "phone" ? "from your phone" : "in the app";
  let until: Date | null = null;
  let lessonId: string | undefined;

  const check = (item as unknown as { context?: { check?: Check } | null }).context?.check ?? null;
  const dated = hasDate(item as Parameters<typeof hasDate>[0]);

  switch (action) {
    case "done":
      await db`update loops set status = 'closed', closed_reason = ${`Done ${who}`}, closed_at = now() where id = ${loopId}`;
      break;
    case "approve_draft":
      if (dated) {
        // "Sent it" on a follow-up: it goes on waiting, and the clock starts over.
        await db`update loops set status = 'waiting', draft_text = null, context = coalesce(context, '{}'::jsonb) || ${db.json({ sent_at: new Date().toISOString() })} where id = ${loopId}`;
        await sentQuietly(loopId);
        break;
      }
      await db`update loops set status = 'closed', closed_reason = ${`Draft approved ${who}; send it from Gmail drafts`}, closed_at = now() where id = ${loopId}`;
      break;
    case "snooze":
      until = snoozeUntil(opts.snooze || "tomorrow");
      // On something you're waiting on, Later moves the date it comes back. It stays on Waiting until then.
      if (dated) { await setPlan(loopId, { at: until.toISOString() }); break; }
      await db`update loops set status = 'snoozed', snooze_until = ${until} where id = ${loopId}`;
      break;
    case "not_important": {
      await db`update loops set status = 'dropped', closed_reason = ${`Not important (you said, ${who})`}, closed_at = now() where id = ${loopId}`;
      const rule = opts.lesson?.trim() || note || `Didn't need me: ${item.title}${item.counterparty ? ` (from ${item.counterparty})` : ""}`;
      lessonId = await addLesson(rule, "noise", "triage", loopId);
      break;
    }
    case "dismiss":
      // Just this one: cleared, and nothing learned from it.
      await db`update loops set status = 'dropped', closed_reason = ${`Dismissed (you, ${who})`}, closed_at = now() where id = ${loopId}`;
      break;
    case "not_mine": {
      await db`update loops set status = 'dropped', closed_reason = ${`Not yours (you said, ${who})`}, closed_at = now() where id = ${loopId}`;
      const rule = opts.lesson?.trim() || note || `Not mine to handle: ${item.title}${item.counterparty ? ` (from ${item.counterparty})` : ""}`;
      lessonId = await addLesson(rule, "noise", "triage", loopId);
      break;
    }
    case "should_interrupt": {
      const rule = opts.lesson?.trim() || note || `Interrupt me for things like: ${item.title}${item.counterparty ? ` (from ${item.counterparty})` : ""}`;
      lessonId = await addLesson(rule, "interrupt", "triage", loopId);
      break;
    }
    case "reopen": {
      // Undo on something you were waiting on puts it back exactly there, date included.
      const [last] = item.kind === "they_owe" ? await db<{ snapshot: { kind?: string; check?: Check | null; draft?: string } | null }[]>`
        select snapshot from actions where user_id = ${USER_ID} and loop_id = ${loopId} and action not in ('keep','reopen','should_interrupt') order by created_at desc limit 1` : [];
      if (last?.snapshot?.kind === "they_owe") {
        await db`update loops set status = 'waiting', snooze_until = null, closed_at = null, closed_reason = null, draft_text = coalesce(${last.snapshot.draft ?? null}, draft_text),
          context = coalesce(context, '{}'::jsonb) || ${db.json((last.snapshot.check ? { check: last.snapshot.check } : {}) as never)} where id = ${loopId}`;
      } else await db`update loops set status = 'open', snooze_until = null, closed_at = null, closed_reason = null,
        title = case when kind = 'they_owe' and context ? 'your_part' then context->>'your_part' else title end,
        kind = case when kind = 'they_owe' and context ? 'your_part' then 'you_owe' else kind end
        where id = ${loopId}`;
      // Undo right after Wrong call or Not mine takes the rule back too.
      await db`update lessons set active = false where user_id = ${USER_ID} and loop_id = ${loopId} and source = 'triage' and created_at > now() - interval '10 minutes'`;
      break;
    }
    case "waiting":
      if (dated) { await waitAgain(loopId); break; }
      // The ball is in their court now: it moves to "Waiting on others" and stops asking for you.
      if (item.kind !== "they_owe" && item.counterparty && item.source !== "claude" && item.source !== "codex") {
        // Kevin did his part, so the title says what's owed back to him (lib/waiting.ts).
        await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null, title = ${waitingTitle(item.title, item.counterparty)},
          context = coalesce(context, '{}'::jsonb) || ${db.json({ sent_at: new Date().toISOString(), your_part: item.title })} where id = ${loopId}`;
      } else {
        await db`update loops set kind = 'they_owe', status = 'waiting', snooze_until = null where id = ${loopId}`;
      }
      await sentQuietly(loopId);
      break;
    case "keep":
      break;
  }

  const snapshot = {
    kind: item.kind, urgency: item.urgency, title: item.title, why: item.why, counterparty: item.counterparty,
    source: item.source, category: item.category, had_draft: !!item.draft_text, briefs_seen: item.briefs_seen,
    ...(check ? { check } : {}), ...(dated && action === "approve_draft" && item.draft_text ? { draft: item.draft_text } : {}),
    age_hours: Math.round((Date.now() - new Date(item.first_seen_at).getTime()) / 3600_000),
  };
  await db`insert into actions (user_id, loop_id, action, via, note, snooze_until, snapshot)
           values (${USER_ID}, ${loopId}, ${action}, ${via}, ${note}, ${until}, ${db.json(snapshot)})`;
  // A Missive item: handling it here does the matching thing in Missive (lib/missive.ts effectFor), unless the
  // caller already changed Missive itself (Close, Comment, Reply, Assign in the panel).
  if (item.source === "missive" && !opts.missiveDone) {
    await import("./missive").then((m) => m.syncTriage(loopId, action)).catch((e) => console.error("missive sync", (e as Error).message));
  }
  if (action === "snooze" && item.counterparty && !lessonId && !dated) {
    lessonId = (await laterPattern(item.counterparty).catch((e) => { console.error("laterPattern", e); return null; })) ?? undefined;
  }
  return { ok: true, loop_id: loopId, action, title: item.title, snoozed_until: until?.toISOString(), lesson_id: lessonId };
}

/** Kevin moved the date something comes back. Recorded like a Later, so undo puts the old plan back. */
export async function moveBack(loopId: string, said: Exclude<Said, { never: true }>, via: Via = "app") {
  const item = await getItem(loopId);
  if (!item) return { ok: false as const, error: "That item is gone" };
  const check = (item as unknown as { context?: { check?: Check } | null }).context?.check ?? null;
  const r = await setPlan(loopId, said);
  if (!r.ok) return r;
  const db = sql();
  await db`insert into actions (user_id, loop_id, action, via, note, snooze_until, snapshot)
           values (${USER_ID}, ${loopId}, 'snooze', ${via}, 'moved the date it comes back', ${r.wait?.at ?? null}, ${db.json({ kind: item.kind, title: item.title, counterparty: item.counterparty, source: item.source, ...(check ? { check } : {}) })})`;
  return r;
}

/**
 * Later teaches once it repeats: the third time in two weeks Kevin pushes something from the same sender
 * to later, that becomes a rule (things from them can wait for a brief). One rule per sender.
 */
async function laterPattern(who: string): Promise<string | null> {
  const db = sql();
  const [c] = await db<{ n: number }[]>`
    select count(*)::int as n from actions
    where user_id = ${USER_ID} and action = 'snooze' and snapshot->>'kind' is distinct from 'they_owe' and snapshot->>'counterparty' = ${who} and created_at > now() - interval '14 days'`;
  if ((c?.n ?? 0) < 3) return null;
  const [seen] = await db`select 1 from lessons where user_id = ${USER_ID} and source = 'pattern' and active and rule ilike ${"%" + who + "%"} limit 1`;
  if (seen) return null;
  return addLesson(`Things from ${who} can usually wait for my next brief (you pushed ${c.n} to later in two weeks)`, "dont_interrupt", "pattern");
}

export async function gradeCall(eventId: string, grade: "right" | "wrong", note?: string | null, via: Via = "app") {
  const db = sql();
  const [ev] = await db<{ summary: string; type: string }[]>`
    update events set grade = ${grade}, grade_note = ${note ?? null}, graded_at = now() where id = ${eventId} and user_id = ${USER_ID}
    returning summary, type`;
  if (!ev) return { ok: false };
  if (grade === "wrong" && (ev.type === "would_interrupt" || ev.type === "notified")) {
    await addLesson(note?.trim() || `Didn't need an interrupt: ${ev.summary}`, "dont_interrupt", "grade");
  }
  await db`insert into actions (user_id, action, via, note, snapshot) values (${USER_ID}, ${"grade_" + grade}, ${via}, ${note ?? null}, ${db.json({ event_id: eventId, type: ev.type, summary: ev.summary })})`;
  return { ok: true };
}

export async function ungradedCalls(limit = 10) {
  return sql()<{ id: string; type: string; summary: string; reason: string | null; source_url: string | null; created_at: Date }[]>`
    select id, type, summary, reason, source_url, created_at from events
    where user_id = ${USER_ID} and grade is null and type in ('would_interrupt','notified','draft')
    order by created_at desc limit ${limit}`;
}

/** How well Brief Me knows the user: agreement on what it surfaced, interrupt accuracy, lessons learned. */
export async function learningStats() {
  const db = sql();
  const [a] = await db<{ agreed: number; disagreed: number; total: number; via_claude: number }[]>`
    select count(*) filter (where action in ('done','approve_draft','snooze'))::int as agreed,
           count(*) filter (where action = 'not_important')::int as disagreed,
           count(*)::int as total,
           count(*) filter (where via = 'claude')::int as via_claude
    from actions where user_id = ${USER_ID} and created_at > now() - interval '30 days'`;
  const [g] = await db<{ right: number; wrong: number }[]>`
    select count(*) filter (where grade = 'right')::int as right, count(*) filter (where grade = 'wrong')::int as wrong
    from events where user_id = ${USER_ID} and type in ('would_interrupt','notified','missed')`;
  const [l] = await db<{ n: number }[]>`select count(*)::int as n from lessons where user_id = ${USER_ID} and active`;
  const byCategory = await db<{ category: string; agreed: number; total: number }[]>`
    select coalesce(snapshot->>'category', snapshot->>'source', 'other') as category,
           count(*) filter (where action in ('done','approve_draft','snooze'))::int as agreed,
           count(*) filter (where action in ('done','approve_draft','snooze','not_important'))::int as total
    from actions where user_id = ${USER_ID} and loop_id is not null group by 1 order by total desc limit 8`;
  const judged = a.agreed + a.disagreed;
  const graded = g.right + g.wrong;
  return {
    surfaced_agreement: judged ? a.agreed / judged : null,
    interrupt_accuracy: graded ? g.right / graded : null,
    actions_30d: a.total,
    actions_via_claude: a.via_claude,
    lessons: l.n,
    by_category: byCategory,
  };
}
