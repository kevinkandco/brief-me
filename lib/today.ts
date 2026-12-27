import { lightContext } from "./askclip";
import { after } from "next/server";
import { synthesize, VOICE_EAGERLY } from "@/lib/audio";
import { sinceBrief } from "@/lib/compose";
import { awayState, heartbeat, trustRecord } from "@/lib/away";
import { getProfile, sql, USER_ID, type Brief } from "@/lib/db";
import { keptOut } from "@/lib/kept";
import { draftClaudeQuestions } from "@/lib/claudeanswer";
import { getItem, getQueue, getWaiting, ungradedCalls, type QueueItem } from "@/lib/triage";
import type { RowCall, RowItem } from "@/app/rows";
import { readableTitle } from "@/lib/readable";
import { backLine } from "@/lib/backline";
import { backTitle, waitOf } from "@/lib/comesback";
import { focusRank, isSlipping, latestFocus, latestTime } from "@/lib/focus";
import { sourcesPhrase } from "@/lib/handoff";
import { backTitle as doneTitle, doneRow, dueWord, isQuestion, outlineLine, outlineRow, backSentence } from "@/lib/backto";
import { HELD_AT, heldResults } from "@/lib/backwork";
import { AGENT_LABEL, currentTimebox, dispatchesFor, nextQuickCheck, runningDispatches, scorecard, type Dispatch } from "@/lib/firewall";

export const TZ = "America/Los_Angeles";
export const ago = (d: Date) => {
  const h = (Date.now() - new Date(d).getTime()) / 3600_000;
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};
export const partOfDay = () => {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
  return h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
};
export const clock = (d: Date | string) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// Closed by Kevin's own tap (triage in the app, in Claude, or on his phone), vs. closed by Brief Me with evidence.
export const closedByKevin = (reason: string | null) => !!reason && /^(Done |Draft approved |Not important \(you said)/.test(reason);

/** Everything the calm, brief and triage screens need, loaded once. */
/** A running hand-off in one line: what it's doing, and where it is when the agent has said. */
function agentWhat(d: { status: string; task: string; plan?: { title: string; steps: string[] } | null; progress?: string | null; steps_done?: number | null }) {
  const title = d.plan?.title ?? d.task.split("\n")[0].replace(/^Do this for Kevin: /, "");
  const of = d.plan?.steps.length && d.steps_done != null ? ` · step ${Math.min(d.steps_done + 1, d.plan.steps.length)} of ${d.plan.steps.length}` : "";
  if (d.status === "queued") return `Starting: ${title.replace(/\.$/, "")}`;
  return `${title.replace(/\.$/, "")}${d.progress ? `. ${d.progress}` : ""}${of}`;
}

/** A loop as a list row (the shape the item panel and lists take). */
export function toRow(l: QueueItem): RowItem {
  const ctx = ((l as unknown as { context?: RowItem["context"] }).context) ?? null;
  // A decision card Kevin already answered keeps "I choose ..." in draft_text only so the check-in can deliver it.
  // It isn't a draft for him to send, so the app never shows it as one (no composer, no Send...).
  const chose = !!ctx?.card_choice && ctx.card_choice_q === ctx.card?.question;
  // Something you're waiting on carries its date. Once that's here it reads as a follow-up, with the one I wrote.
  const wait = waitOf(l);
  const sentBefore = !!wait && !(l as unknown as { context?: { check?: { wrote_at?: string | null } } }).context?.check?.wrote_at;
  return {
    wait: wait ?? undefined,
    id: l.id, title: wait?.back ? backTitle(wait) : l.source === "claude" || l.source === "codex" ? readableTitle(l.title) : l.title, kind: l.kind, urgency: l.urgency, counterparty: l.counterparty, source: l.source,
    source_url: l.source_url, why: l.why, summary: l.summary, draft_text: chose || (wait && (!wait.back || sentBefore)) ? null : l.draft_text,
    due: l.due_at ? new Date(l.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ }) : null,
    age: ago(l.first_seen_at), first: new Date(l.first_seen_at).toISOString(), last: new Date(l.last_seen_at).toISOString(),
    context: lightContext(ctx),
  };
}

/** One item by id, as a row, whatever list it sits in (or none): for landing straight on it from an alert. */
export async function loadRow(id: string): Promise<RowItem | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const l = await getItem(id);
  if (!l) return null;
  const row = toRow(l);
  const d = (await dispatchesFor([id])).get(id);
  if (d) addDispatch(row, d);
  return row;
}

/** Agent work on a row: offered, under way, or back. Back with an outline or a date, the row says what to do with it. */
function addDispatch(it: RowItem, d: Dispatch) {
  const b = d.plan?.back ?? null;
  it.dispatch = { id: d.id, status: d.status, agent: d.agent, result: d.result, result_url: d.result_url, user_part: d.user_part, session_url: d.session_url, started_by: d.started_by,
    plan: d.plan ? { title: d.plan.title, doing: d.plan.doing, steps: d.plan.steps, with: sourcesPhrase(d.plan), mac: macWhere(d.plan.place) } : null, progress: d.progress ?? null, steps_done: d.steps_done ?? null,
    started_at: d.started_at ? new Date(d.started_at).toISOString() : null, when: backSentence(b) };
  if (!b) return;
  const due = dueWord(b);
  if (due) it.due = due;
  if (d.status !== "done") return;
  // It's on Claude's timing, not moved by Kevin, so "Back: you moved it" would be wrong.
  it.back = null;
  const outline = b.stage === "outline" && !isQuestion(d.user_part);
  it.dispatch.outline = outline ? { line: outlineLine(b), row: outlineRow(b) } : null;
  it.dispatch.note = outline ? null : doneRow(b);
  it.dispatch.brief = !isQuestion(d.user_part);
  const words = (d.result_body ?? "").split(/\s+/).length;
  it.dispatch.mins = !outline && words > 150 ? Math.max(1, Math.round(words / 220)) : null;
  const title = doneTitle(b, d.plan?.thing, d.user_part, d.category);
  if (title) it.title = title;
}

export async function loadToday() {
  const db = sql();
  // Everything that doesn't depend on something else is asked for at once (the database is a round trip away).
  const { listKnowledge, matcher } = await import("./knowledge");
  const [profile, [brief], queue, waiting, calls, away, trust, kept, sentRaw, closed, knowledge, versions, running, timebox, score, blind, focus, time, held] = await Promise.all([
    getProfile(),
    db<Brief[]>`
      select id, kind, headline, body_md, spoken_text, (audio_mp3 is not null or audio_url is not null) as has_audio, stats, created_at
      from briefs where user_id = ${USER_ID} order by created_at desc limit 1`,
    getQueue(20), getWaiting(60), ungradedCalls(5), awayState(), trustRecord(),
    // Kept out: every line, plus the email count the audio also uses (lib/kept.ts), so the two agree.
    keptOut(),
    db<{ summary: string; created_at: Date; loop_id: string | null }[]>`
      select summary, created_at, loop_id from events where user_id = ${USER_ID} and type = 'handled'
      and (summary like 'Sent your%' or summary like 'Posted your%')
      and created_at > now() - interval '36 hours' order by created_at desc limit 40`,
    db<{ id: string; title: string; closed_reason: string | null; source_url: string | null; counterparty: string | null; source: string | null; did: string | null; closed_at: Date }[]>`
      select id, title, closed_reason, source_url, counterparty, source, context->>'did' as did, closed_at from loops where user_id = ${USER_ID} and status in ('closed','dropped')
      and closed_at > now() - interval '36 hours' order by closed_at desc limit 16`,
    listKnowledge().catch(() => []),
    db<{ id: string; kind: string; created_at: Date; stats: { needs_you?: number; handled?: number } | null; chars: number; headline: string | null }[]>`
      select id, kind, created_at, stats, length(coalesce(spoken_text, '')) as chars, headline from briefs where user_id = ${USER_ID} order by created_at desc limit 60`,
    runningDispatches(), currentTimebox(), scorecard(7), nextQuickCheck(), latestFocus(), latestTime(), heldResults(),
  ]);
  const beat = heartbeat(profile);
  // Claude asked something that can be answered from here: have a draft reply ready, like an email.
  after(() => draftClaudeQuestions().catch(() => 0));

  // Scheduled briefs (morning, evening) arrive without audio: voice the newest one in the background.
  // One try at a time; if ElevenLabs failed, the next look after 4 minutes tries again. Every other brief
  // is voiced only when someone presses play (/audio/[id] calls ensureAudio), since most are never heard.
  if (brief && !brief.has_audio && brief.spoken_text && VOICE_EAGERLY.has(brief.kind) && process.env.ELEVENLABS_API_KEY) {
    const id = brief.id, text = brief.spoken_text;
    after(async () => {
      const [claimed] = await db<{ n: number }[]>`
        insert into events (user_id, type, summary) select ${USER_ID}, 'run', ${`voicing:${id}`}
        where not exists (select 1 from events where user_id = ${USER_ID} and type = 'run' and summary = ${`voicing:${id}`}
                          and created_at > now() - interval '4 minutes')
        returning 1 as n`;
      if (claimed) await synthesize(id, text).catch(() => false);
    });
  }

  const filtered = kept.rows;
  const keptEmails = kept.emails;
  // One row per reply. A loop that logged the same send more than once (the Dec 9 repeat) shows once.
  const sentSeen = new Set<string>();
  const sent = sentRaw.filter((r) => {
    const k = `${r.loop_id ?? ""}|${r.summary}`;
    if (sentSeen.has(k)) return false;
    sentSeen.add(k);
    return true;
  }).slice(0, 10);

  const all: RowItem[] = queue.map(toRow);
  const onThem = waiting.map(toRow);
  // A Claude ask about a pull request that has since merged or closed is done: drop it now and close the
  // loop, instead of waiting for the next check-in to notice ("Say ship on PR 42" after PR 42 shipped).
  const [shipped, newer, disp] = await Promise.all([mergedPulls([...all, ...onThem]), brief ? sinceBrief(brief.created_at) : Promise.resolve([]), dispatchesFor(all.map((i) => i.id))]);
  if (shipped.size) {
    for (let i = all.length - 1; i >= 0; i--) if (shipped.has(all[i].id)) all.splice(i, 1);
    after(async () => {
      for (const [id, why] of shipped) {
        await db`update loops set status = 'closed', closed_at = now(), closed_reason = ${why}
          where id = ${id} and user_id = ${USER_ID} and status in ('open','waiting','snoozed')`.catch(() => null);
      }
    });
  }
  // What Kevin told Brief Me about the people behind these items.
  const knownFor = matcher(knowledge);
  for (const it of all) {
    if (it.source === "claude" || it.source === "codex") continue;
    const k = knownFor(it.counterparty);
    it.known = k && k.kind === "person" ? { note: k.note, priority: k.priority } : null;
  }
  // Why something is back, for triage. Only what Kevin moved to later needs a lookup: when he did it.
  const due = queue.filter((l) => l.status === "snoozed").map((l) => l.id);
  const moved = new Map((due.length ? await db<{ loop_id: string; at: Date }[]>`
    select loop_id, max(created_at) as at from actions where user_id = ${USER_ID} and action = 'snooze' and loop_id = any(${due}::uuid[]) group by loop_id`.catch(() => []) : []).map((r) => [r.loop_id, r.at]));
  const loops = new Map(queue.map((l) => [l.id, l]));
  for (const it of all) {
    const l = loops.get(it.id);
    if (l) it.back = backLine({ status: l.status, snooze_until: l.snooze_until, context: it.context, snoozed_at: moved.get(l.id) });
  }
  // Agent work on these items: offered, under way, or done and waiting for Kevin's verdict.
  for (const it of all) {
    const d = disp.get(it.id);
    if (d) addDispatch(it, d);
  }
  // One row per topic: the most urgent item leads, the rest ride along as connected sources. Only when
  // sure: a shared topic label alone isn't enough (Kevin, Dec 8: "mostly not related"). It also needs the
  // same thread, the same person, or a clearly shared subject. Claude threads only join on the same PR/doc.
  const byTopic = new Map<string, RowItem[]>();
  const grouped: RowItem[] = [];
  const who = (c: string | null) => (c ?? "").replace(/\s*<[^>]+>/, "").replace(/"/g, "").replace(/^(Claude|Codex): .*/, "").trim().toLowerCase();
  const STOP = new Set(["with", "from", "about", "your", "this", "that", "re:", "fwd:", "need", "needs", "reply", "review", "update", "check", "follow"]);
  const words = (t: string) => new Set(t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
  const thread = (i: RowItem) => { const c = (i.context ?? {}) as Record<string, unknown>; return (typeof c.email_thread === "string" ? c.email_thread : typeof c.thread_ts === "string" ? c.thread_ts : null); };
  const artifact = (i: RowItem) => (typeof i.context?.artifact === "string" ? i.context.artifact : (i.context?.artifact as { url?: string } | undefined)?.url) ?? null;
  const sure = (a: RowItem, b: RowItem) => {
    const ag = (i: RowItem) => i.source === "claude" || i.source === "codex";
    if (ag(a) || ag(b)) return !!artifact(a) && artifact(a) === artifact(b);
    if (thread(a) && thread(a) === thread(b)) return true;
    if (who(a.counterparty) && who(a.counterparty) === who(b.counterparty)) return true;
    const wa = words(a.title); let shared = 0;
    for (const w of words(b.title)) if (wa.has(w)) shared++;
    return shared >= 2;
  };
  for (const it of all) {
    const t = it.context?.topic?.trim().toLowerCase();
    const lead = t ? byTopic.get(t)?.find((l) => sure(l, it)) : undefined;
    if (lead) {
      (lead.linked ??= []).push({ id: it.id, title: it.title, source: it.source, source_url: it.source_url, counterparty: it.counterparty, first: it.first });
      continue;
    }
    if (t) byTopic.set(t, [...(byTopic.get(t) ?? []), it]);
    grouped.push(it);
  }
  const isAgent = (i: { source: string | null }) => i.source === "claude" || i.source === "codex";
  const isAhead = (i: RowItem) => !!i.context?.ahead;
  const aheadAt = (i: RowItem) => new Date(i.context?.meeting?.start ?? i.context?.conflict?.when ?? i.context?.promise?.due ?? "2999-01-01").getTime();
  // Where to focus: the check-in's top picks lead the list, whatever kind of item they are.
  const focused = (i: RowItem) => focusRank(i.context) !== null;
  // Slipping: tasks and threads going stale. Shown on their own, not as "coming up".
  const slipping = grouped.filter((i) => !focused(i) && isSlipping(i.context) && !(isAgent(i) && i.kind === "fyi"));
  // Looking around corners: meetings to prep, clashes, and things Kevin said he'd do. Soonest first.
  const ahead = grouped.filter((i) => isAhead(i) && !focused(i) && !isSlipping(i.context)).sort((a, b) => aheadAt(a) - aheadAt(b));
  const items = grouped.filter((i) => (focused(i) || (!isAhead(i) && !isSlipping(i.context))) && !(isAgent(i) && i.kind === "fyi"))
    .sort((a, b) => (focusRank(a.context) ?? 99) - (focusRank(b.context) ?? 99));
  // The next meeting that has prep, within 3 hours, for the calm home's nudge.
  const upNext = ahead.find((i) => i.context?.ahead === "meeting" && i.context.meeting?.start && aheadAt(i) > Date.now() && aheadAt(i) - Date.now() < 3 * 3600_000) ?? null;
  const agentMoving = grouped.filter((i) => isAgent(i) && i.kind === "fyi");
  const rowCalls: RowCall[] = calls.filter((c) => c.type !== "draft").map((c) => ({ id: c.id, type: c.type, summary: c.summary, reason: c.reason, when: ago(c.created_at) }));

  // Agent work finished while Kevin was away, for the away receipt.
  const agentDone = away && !away.live
    ? (await db<{ result: string | null; task: string; title: string | null }[]>`
        select result, task, plan->>'title' as title from dispatches where ${db.unsafe(HELD_AT)} is null and user_id = ${USER_ID} and status in ('done','accepted','edited')
        and finished_at > ${away.session.started_at} order by finished_at desc limit 5`.catch(() => [])).map((d) => d.result ?? d.title ?? d.task.split("\n")[0].replace(/^Do this for Kevin: /, ""))
    : [];
  // People and AI sessions Kevin is waiting on, in plain words.
  const waitBy = new Map(onThem.map((i) => [i.id, i.wait]));
  const waitingRows = [
    ...running.map((d) => ({ id: d.id, who: `Agent · ${AGENT_LABEL[d.agent] ?? "Agent"}`, what: d.plan?.back ? d.plan.title.replace(/\.$/, "") : agentWhat(d), when: d.plan?.back ? `Claude is working. ${d.plan.back.mode === "next" && !d.plan.back.need_by && d.plan.back.stage === "full" ? "No date on this one, so it's in your next brief." : backSentence(d.plan.back)}` : undefined, age: ago(d.started_at ?? d.created_at), url: d.session_url, first: new Date(d.created_at).toISOString(), last: new Date(d.started_at ?? d.created_at).toISOString() })),
    // Finished early, held until the morning he asked for. "Read it now" brings it straight away.
    ...held.map((h) => ({ id: h.id, who: "Agent · Claude", what: h.title, when: h.line, held: { dispatchId: h.id, loopId: h.loop_id, title: h.title, line: h.line }, age: ago(new Date(h.finished_at)), url: null, first: h.created_at, last: h.finished_at })),
    // Back today means it's in Needs you, so it isn't counted here too. A merged PR isn't waiting on anyone.
    ...waiting.filter((w) => !shipped.has(w.id) && !waitBy.get(w.id)?.back).map((w) => ({ wait: waitBy.get(w.id), id: w.id, who: w.counterparty ?? "Someone", what: readableTitle(w.title), age: ago(w.first_seen_at), url: w.source_url, first: new Date(w.first_seen_at).toISOString(), last: new Date(w.last_seen_at).toISOString(), handoff: handoffOf((w as unknown as { context?: unknown }).context) })),
    ...agentMoving.map((m) => ({ id: m.id, who: `Claude · ${(m.counterparty ?? "").replace(/^Claude: /, "")}`, what: `Working on: ${readableTitle(m.title)}`, age: m.age, url: m.source_url, first: m.first, last: m.last })),
  ];

  const closedAll = closed;

  return {
    held, shipped, waitingItems: onThem, versions, closedAll, agentMoving, ahead, slipping, focus, time, upNext, timebox, score, blind, agentDone,
    profile, brief, beat, away, trust, items, rowCalls, waitingRows, newer,
    filtered, keptEmails, sent,
    closedMine: closed.filter((c) => closedByKevin(c.closed_reason)),
    closedAuto: closed.filter((c) => !closedByKevin(c.closed_reason)),
    name: profile.display_name?.split(" ")[0] ?? "Kevin",
  };
}

/** A hand-off to a person rides on the loop (lib/delegate.ts); lists only need who, state and the last line. */
function handoffOf(ctx: unknown): { state: string; to: string; signal: string | null } | null {
  const h = (ctx as { handoff?: { state?: string; to?: string; signal?: string | null } } | null)?.handoff;
  return h?.state && h.to ? { state: h.state, to: h.to, signal: h.signal ?? null } : null;
}

// ---- Pull requests that already shipped ------------------------------------------------------------------

const PULL = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/;
const pullCache = new Map<string, { state: "merged" | "closed" | "open"; at: number }>();

/**
 * Claude items whose pull request has merged or closed, with the closing reason. An ask names one PR. A row that
 * only says "Claude has draft #162 open" (lib/projectprs.ts) lists its PRs in context.prs and links to the thread
 * instead, so it goes once every PR on it is settled. Work that merely mentions a PR stays.
 */
async function mergedPulls(items: RowItem[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const token = process.env.GITHUB_TOKEN;
  if (!token) return out;
  type Pull = { repo: string; n: number };
  const asks = items.filter((i) => i.source === "claude" || i.source === "codex").map((i): { id: string; pulls: Pull[] } | null => {
    const c = i.context as unknown as { artifact?: { url?: string }; page_url?: string; prs?: { repo?: string; number?: number; state?: string }[] } | null;
    const url = [c?.artifact?.url, c?.page_url, i.source_url].find((u) => u && PULL.test(u));
    const m = url?.match(PULL);
    if (i.kind !== "they_owe") return m ? { id: i.id, pulls: [{ repo: `${m[1]}/${m[2]}`, n: Number(m[3]) }] } : null;
    const open = (c?.prs ?? []).filter((p) => p.repo && p.number && p.state !== "merged" && p.state !== "closed").map((p) => ({ repo: p.repo!, n: p.number! }));
    if (open.length) return { id: i.id, pulls: open.slice(0, 4) };
    const named = i.title.match(/\bhas (?:a )?draft (?:PR )?#(\d+) open\b/i);
    if (!named) return null;
    return { id: i.id, pulls: [{ repo: m ? `${m[1]}/${m[2]}` : c?.prs?.[0]?.repo ?? "", n: Number(named[1]) }] };
  }).filter((x): x is { id: string; pulls: Pull[] } => !!x && x.pulls.every((p) => /^[\w.-]+\/[\w.-]+$/.test(p.repo)));
  await Promise.all(asks.slice(0, 12).map(async ({ id, pulls }) => {
    const states = await Promise.all(pulls.map((p) => pullState(p.repo, p.n, token)));
    if (states.every((s) => s === "merged" || s === "closed")) out.set(id, pulls.map((p, i) => `PR ${p.n} ${states[i]}`).join(", "));
  }));
  return out;
}

async function pullState(repo: string, n: number, token: string): Promise<"merged" | "closed" | "open" | null> {
  const key = `${repo}#${n}`;
  const hit = pullCache.get(key);
  if (hit && Date.now() - hit.at <= 5 * 60_000) return hit.state;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/pulls/${n}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "brief-me" }, signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { merged_at?: string | null; state?: string };
    const state = j.merged_at ? "merged" as const : j.state === "closed" ? "closed" as const : "open" as const;
    pullCache.set(key, { state, at: Date.now() });
    return state;
  } catch { return null; }
}

/** Which Mac a hand-off runs on, for the row (Paper Pb1J C): "Mac Studio · sound", and whether it's waiting for that Mac. */
function macWhere(p: import("./placeline").PlaceUse | null | undefined) {
  if (!p || p.runs !== "mac" || !p.machine_id) return null;
  const name = p.machine_name ? p.machine_name.replace(/^.+?[’']s\s+/, "") : "Mac";
  return { name, folder: p.folder ? p.folder.split("/").pop() ?? null : null, waiting: !!p.waiting, alt: p.waiting?.alt ?? null };
}
