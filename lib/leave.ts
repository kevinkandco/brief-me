import { sql, USER_ID } from "./db";
import { getWorking, type Working } from "./modes";

/**
 * Leaving mid-work (Paper "Keep Claude going when you leave", Dec 11). Kevin is in Focus, his daughter wakes up, he goes.
 *
 *   End focus ▾ "Step away"  Focus closes, Away opens, his place is saved. Claude work already running is told he
 *                            left and finishes what it safely can ("Claude keeps going either way", Kevin, Dec 11).
 *   No tap: the Mac app says the screen has been locked for 10 minutes (/api/presence). Same thing.
 *   Brief Me never starts new work on its own.
 *
 * Back: when focus time is left, Kevin lands on "Where you were" (app/resume.tsx), not the brief.
 * Nothing here needs a migration: the place rides in away_sessions.working.
 */

export type Place = {
  title: string;
  key?: string | null;
  source?: string | null;
  url?: string | null;
  /** Focus minutes left when he left, and the block's end. */
  left_min: number | null;
  focus_until: string | null;
  /** The Claude work he was in, if any. */
  claude: { loop_id: string; label: string; where: string; url: string | null; asked: string | null; said: string | null } | null;
  /** Written after he leaves (Haiku): where the two of them were, and his next step. */
  were?: string | null;
  next?: string | null;
  at: string;
  how: "menu" | "mac";
};
export type LeaveWorking = Partial<Working> & { place?: Place; keep_going?: boolean; auto?: "mac"; resumed?: boolean; dismissed?: boolean };

const clip = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

type ClaudeRow = { id: string; title: string; counterparty: string | null; source_url: string | null; context: Record<string, unknown> | null };

/** The Claude work Kevin was in: a Claude Code session on the Mac or a project thread that moved in the last 30 minutes. */
export async function claudeYouWereIn(): Promise<ClaudeRow | null> {
  const [r] = await sql()<ClaudeRow[]>`
    select id, title, counterparty, source_url, context from loops
    where user_id = ${USER_ID} and source in ('claude','codex') and status in ('open','waiting')
      and coalesce(context->>'auto','') <> '1'
      and coalesce((context->>'last_active')::timestamptz, last_seen_at) > now() - interval '30 minutes'
    order by coalesce((context->>'last_active')::timestamptz, last_seen_at) desc limit 1`.catch(() => []);
  return r ?? null;
}

const whereOf = (c: ClaudeRow) => (c.context?.where === "mac" ? "Claude Code on your Mac" : c.context?.where === "project" ? "a Claude project thread" : c.context?.where === "chat" ? "a Claude chat" : c.context?.where === "cowork" ? "Cowork" : "Claude");
const labelOf = (c: ClaudeRow) => (c.counterparty ?? "Claude").replace(/^(Claude|Codex):\s*/, "").replace(/\s*\(Mac\)$/, "");

/** For the End focus menu: the Step away line. Claude work already running keeps going either way (Kevin, Dec 11). */
export async function keepGoingOffer(working: Working | null): Promise<{ label: string; detail: string }> {
  const c = await claudeYouWereIn();
  const placeTxt = working?.title && !working.none ? `Your place in ${clip(working.title, 40)} is saved` : "Your place is saved";
  return { label: "Step away", detail: `Straight to Away. ${placeTxt}${c ? `, and Claude keeps going on ${clip(c.title, 40)}` : ""}. Nothing is marked read.` };
}

async function liveSession() {
  const [s] = await sql()<{ id: string; mode: string; started_at: Date; planned_until: Date | null; working: LeaveWorking | null }[]>`
    select id, mode, started_at, planned_until, working from away_sessions where user_id = ${USER_ID} and ended_at is null
      and (planned_until is null or planned_until > now()) order by started_at desc limit 1`.catch(() => []);
  return s ?? null;
}

/**
 * Leave now. From Focus: save the place, close Focus, open Away. From no mode: open Away.
 * Returns what happened so callers can say it.
 */
export async function stepAway(opts: { keepGoing: boolean; how: "menu" | "mac" }): Promise<{ ok: boolean; did: string }> {
  const db = sql();
  const s = await liveSession();
  if (s && s.mode !== "focus") {
    // Already away. A lock on top of Away changes nothing, except the menu's "keep going" choice.
    if (opts.how === "menu") await db`update away_sessions set working = coalesce(working, '{}'::jsonb) || ${db.json({ keep_going: opts.keepGoing })} where id = ${s.id}`;
    return { ok: true, did: "already away" };
  }
  const working = s ? (await getWorking()) : null;
  const c = await claudeYouWereIn();
  const place: Place | null = s && working?.title && !working.none ? {
    title: working.title, key: working.key ?? null, source: working.source ?? null, url: working.url ?? null,
    left_min: s.planned_until ? Math.max(0, Math.round((new Date(s.planned_until).getTime() - Date.now()) / 60000)) : null,
    focus_until: s.planned_until ? new Date(s.planned_until).toISOString() : null,
    claude: c ? { loop_id: c.id, label: labelOf(c), where: String(c.context?.where ?? ""), url: c.source_url, asked: (c.context?.asked as string) ?? null, said: (c.context?.did as string) ?? (c.context?.needs as string) ?? null } : null,
    at: new Date().toISOString(), how: opts.how,
  } : s && c ? {
    title: c.title, key: null, source: "claude", url: c.source_url, left_min: s.planned_until ? Math.max(0, Math.round((new Date(s.planned_until).getTime() - Date.now()) / 60000)) : null,
    focus_until: s.planned_until ? new Date(s.planned_until).toISOString() : null,
    claude: { loop_id: c.id, label: labelOf(c), where: String(c.context?.where ?? ""), url: c.source_url, asked: (c.context?.asked as string) ?? null, said: (c.context?.did as string) ?? null },
    at: new Date().toISOString(), how: opts.how,
  } : null;

  // Only Claude work already RUNNING keeps going. Nothing new starts without Kevin's tap.
  const keepGoing = opts.keepGoing;
  const next: LeaveWorking = { title: "", ...(place ? { place } : {}), keep_going: keepGoing, ...(opts.how === "mac" ? { auto: "mac" as const } : {}) };
  // Focus ends at the moment he left (not its planned end), so the receipt and time back stay honest.
  await db`update away_sessions set ended_at = now() where user_id = ${USER_ID} and ended_at is null`.catch(() => null);
  await db`insert into away_sessions (user_id, mode, planned_until, working) values (${USER_ID}, 'away', null, ${db.json(next as never)})`;
  await db`update profiles set mode = 'away', mode_until = null where user_id = ${USER_ID}`;
  await import("./blocks").then((m) => m.endRunningBlocks()).catch(() => null);
  await import("./spotify").then((m) => m.musicStop()).catch(() => null);
  await import("./slackstatus").then((m) => m.slackGoQuiet("away", null)).catch(() => null);
  const line = opts.how === "mac" ? "You left your Mac" : "You stepped away";
  await db`insert into events (user_id, type, summary, source) values (${USER_ID}, 'handled', ${`${line}${place ? ` in the middle of ${clip(place.title, 80)}` : ""}${keepGoing ? (c ? ". Claude keeps going on what it was doing" : "") : ""}`}, 'brief-me')`.catch(() => null);

  if (place) {
    const { after } = await import("next/server");
    after(async () => { await writePlace().catch(() => null); });
  }
  return { ok: true, did: place ? "saved your place" : "away" };
}

/** Back at the Mac (unlocked). Only ends an Away the Mac started; an Away Kevin chose keeps running until he says so. */
export async function backAtMac(): Promise<{ ok: boolean; did: string }> {
  const s = await liveSession();
  if (!s) return { ok: true, did: "not away" };
  if (s.working?.auto !== "mac") return { ok: true, did: "away you chose stays on" };
  const db = sql();
  await db`update away_sessions set ended_at = now() where id = ${s.id}`;
  await db`update profiles set mode = null, mode_until = null where user_id = ${USER_ID}`;
  await import("./slackstatus").then((m) => m.slackBack()).catch(() => null);
  const { after } = await import("next/server");
  after(async () => { await (await import("./autobrief")).autoBrief("back").catch(() => null); });
  return { ok: true, did: "back" };
}

/** Claude may keep going right now: Kevin is away (not in Focus) and didn't say "Step away now". */
export async function keepGoingNow(): Promise<{ on: boolean; until: string | null; since: string | null }> {
  const s = await liveSession();
  if (!s || s.mode === "focus" || s.working?.keep_going === false) return { on: false, until: null, since: null };
  const fmt = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });
  return { on: true, until: s.planned_until ? fmt(new Date(s.planned_until)) : null, since: fmt(new Date(s.started_at)) };
}

/** Write "where you were" and the next step, from the task and the last Claude turns. Runs after he's gone. */
async function writePlace() {
  const db = sql();
  const [s] = await db<{ id: string; working: LeaveWorking | null }[]>`
    select id, working from away_sessions where user_id = ${USER_ID} and working ? 'place' order by started_at desc limit 1`;
  const p = s?.working?.place;
  if (!p || p.were) return;
  const { askFast } = await import("./reply");
  const facts = [`Task: ${p.title}`, p.claude?.asked ? `Kevin last asked Claude: ${p.claude.asked}` : null, p.claude?.said ? `Claude last said: ${p.claude.said}` : null].filter(Boolean).join("\n");
  const { msg } = await askFast({
    max_tokens: 200,
    messages: [{ role: "user", content: `Kevin stepped away mid-task. In plain words, write two short lines he'll read when he's back.\nLine 1 (WERE): where he and Claude got to, in one sentence, addressed to him ("You and Claude had...").\nLine 2 (NEXT): his next step, starting with a verb, under 8 words.\nNo em dashes. Reply exactly:\nWERE: ...\nNEXT: ...\n\n${facts}` }],
  });
  const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const were = /WERE:\s*(.+)/.exec(text)?.[1]?.trim() ?? null;
  const next = /NEXT:\s*(.+)/.exec(text)?.[1]?.trim() ?? null;
  await db`update away_sessions set working = jsonb_set(working, '{place}', (working->'place') || ${db.json({ were, next })}) where id = ${s.id}`;
}

export type Resume = { sessionId: string; place: Place; left: number; claudeDone: { title: string; at: string } | null; waiting: number; claudeUrl: string | null };

/** Back with focus time left: offer to pick up where he left off. Only within 3 hours, once. */
export async function resumeOffer(): Promise<Resume | null> {
  const db = sql();
  const [s] = await db<{ id: string; started_at: Date; ended_at: Date | null; working: LeaveWorking | null }[]>`
    select id, started_at, ended_at, working from away_sessions where user_id = ${USER_ID} order by started_at desc limit 1`.catch(() => []);
  const w = s?.working;
  if (!s || !s.ended_at || !w?.place || w.resumed || w.dismissed) return null;
  if (Date.now() - new Date(s.ended_at).getTime() > 3 * 3600_000) return null;
  const p = w.place;
  // Focus time left: what was left when he went. A focus block that would have ended long ago still gets 25 minutes.
  const left = p.left_min != null ? Math.max(15, p.left_min) : 25;
  const [done] = p.claude ? await db<{ title: string; at: Date }[]>`
    select title, coalesce(closed_at, last_seen_at) as at from loops where id = ${p.claude.loop_id}
      and coalesce(closed_at, last_seen_at) > ${new Date(p.at)}`.catch(() => []) : [];
  const [wait] = await db<{ n: number }[]>`
    select count(*)::int as n from loops where user_id = ${USER_ID} and status = 'open' and kind <> 'they_owe' and first_seen_at > ${new Date(p.at)}`.catch(() => [{ n: 0 }]);
  return { sessionId: s.id, place: p, left, claudeDone: done ? { title: done.title, at: new Date(done.at).toISOString() } : null, waiting: wait?.n ?? 0, claudeUrl: p.claude?.url ?? null };
}

/** Mark the offer used (picked up) or set aside (went to the brief instead). */
export async function closeResume(sessionId: string, how: "resumed" | "dismissed") {
  const db = sql();
  await db`update away_sessions set working = coalesce(working, '{}'::jsonb) || ${db.json({ [how]: true })} where id = ${sessionId} and user_id = ${USER_ID}`;
}

/**
 * A Claude chat hands itself over (Paper Pa1E B). Kevin tells a chat "I have to run, keep going". The chat has the
 * Brief Me connector, so it calls the hand_off tool with what's settled and what's next. Brief Me can't read his
 * regular chats, so this is the only way in. The job runs like any hand-off (lib/handoff.ts) and lands in his brief.
 * Kevin asked for it in the chat, so it starts right away.
 */
export async function chatHandOff(h: { title: string; settled: string; next: string; steps: string[]; done_when: string; chat_title?: string | null; chat_url?: string | null; repo?: string | null; kevin_part?: string | null }) {
  const db = sql();
  const title = clip(h.title, 120);
  const { placeFor, placeLine } = await import("./places");
  const place = await placeFor({ title, topic: h.chat_title ?? null }, h.repo ?? null);
  const [loop] = await db<{ id: string }[]>`
    insert into loops (user_id, dedupe_key, kind, title, why, summary, counterparty, source, source_url, urgency, status, context)
    values (${USER_ID}, ${`chat-handoff:${crypto.randomUUID()}`}, 'they_owe', ${title}, 'You handed this over from a Claude chat',
            ${clip(h.settled, 1500)}, 'Claude', 'claude', ${h.chat_url ?? null}, 'today', 'waiting',
            ${db.json({ where: "chat", chat_title: h.chat_title ?? null, next: "Claude is working on it", asked: clip(h.next, 300) } as never)})
    returning id`;
  const { composePrompt, handoffHabits } = await import("./handoff");
  const plan = {
    title, doing: clip(h.next, 300), steps: h.steps.slice(0, 6).map((s) => clip(s, 200)), done_when: clip(h.done_when, 300),
    repo: place.repo, user_part: h.kevin_part?.trim() || "Read the draft and say what's next.", category: place.repo ? "code_fix" : "draft",
    sources: [{ key: "chat", label: h.chat_title ? `Your Claude chat "${clip(h.chat_title, 60)}"` : "Your Claude chat", detail: "what you two settled", text: h.settled, on: true, fixed: true }],
    change: null, origin: "menu" as const, planned_at: new Date().toISOString(), batch: "away" as const, batch_at: new Date().toISOString(),
    place, habits: await handoffHabits(),
  };
  const [d] = await db<{ id: string }[]>`
    insert into dispatches (user_id, loop_id, category, agent, task, repo, user_part, status, started_by, plan)
    values (${USER_ID}, ${loop.id}, ${plan.category}, 'claude_code', ${title}, ${plan.repo}, ${plan.user_part}, 'queued', 'kevin', ${db.json(plan as never)})
    returning id`;
  await db`update dispatches set task = ${composePrompt(plan, d.id, loop.id)} where id = ${d.id}`;
  await db`insert into events (user_id, type, summary, loop_id, source) values (${USER_ID}, 'handled', ${`You handed "${title}" over from a Claude chat`}, ${loop.id}, 'claude')`.catch(() => null);
  const { fireAgent, fireNow } = await import("./opencheck");
  const fired = (await fireAgent(d.id).catch(() => false)) || (await fireNow().catch(() => false));
  return { dispatch_id: d.id, loop_id: loop.id, started: fired, where: placeLine(place) };
}
