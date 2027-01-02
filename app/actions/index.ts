"use server";

import { endAway, startAway } from "@/lib/away";
import { revalidatePath } from "next/cache";
import { plainError } from "@/lib/plainerror";
import { sql, USER_ID } from "@/lib/db";
import { checkOnOpen, fireNow, lastRun, undoDelivery } from "@/lib/opencheck";
import { answerMac, chooseCardOption } from "@/lib/claudeanswer";
import { queueReply, saveReply, sendReply, sendTarget, writeNudge, writeReply } from "@/lib/reply";
import { loadOriginal } from "@/lib/original";
import { cancelScheduled, composeContext, sendMail, type SendMailInput } from "@/lib/mail";
import { loadSlackThread, reactSlack, searchSlackPeople } from "@/lib/slackread";
import { laterDefaults } from "@/lib/later";
import { addLesson, applyAction, forgetLesson, gradeCall, ACTIONS, type TriageAction } from "@/lib/triage";
import type { Said, Wait } from "@/lib/comesback";
import * as fyi from "@/lib/fyi";
import * as calls from "@/lib/calls";

export async function triage(loopId: string, action: string, snooze?: string, lesson?: string) {
  if (!(ACTIONS as readonly string[]).includes(action)) return { ok: false };
  const r = await applyAction(loopId, action as TriageAction, "app", { snooze, lesson });
  revalidatePath("/");
  return { ok: r.ok, lesson: !!r.lesson_id };
}

/** Save Kevin's reply on the item. The next check-in puts it in Gmail or Slack drafts; nothing is ever sent. */
export async function prepareSend(loopId: string) {
  try { return await sendTarget(loopId); } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** Sends only with the recipient Kevin just confirmed on screen. */
export async function sendNow(loopId: string, text: string, confirmedTo: string, all = true) {
  try {
    const r = await sendReply(loopId, text, confirmedTo, all);
    // Things only the check-in can deliver go out now, not at the top of the hour.
    const now = r.ok && r.later ? await fireNow(loopId).catch(() => false) : false;
    revalidatePath("/");
    revalidatePath("/brief");
    return { ...r, now };
  } catch (e) {
    return { ok: false, error: plainError(e) };
  }
}

/** Kevin picked one of a Claude decision card's options. The check-in fires now to take it to the thread. */
export async function chooseCard(loopId: string, index: number) {
  try {
    const r = await chooseCardOption(loopId, index);
    if (r.ok) await fireNow().catch(() => false);
    revalidatePath("/");
    return r;
  } catch (e) {
    return { ok: false, error: plainError(e) };
  }
}

/** Kevin tapped Allow once or Deny (optionally with a note) for Claude Code holding on his Mac. */
export async function answerClaudeCode(loopId: string, kind: "allow" | "deny" | "reply", text?: string) {
  try {
    return await answerMac(loopId, kind, text);
  } catch (e) {
    return { ok: false, error: plainError(e) };
  }
}

export async function saveDraft(loopId: string, text: string) {
  const r = await saveReply(loopId, text);
  revalidatePath("/");
  return r;
}

/** Draft a follow-up for something Kevin is waiting on. Nothing is sent. */
export async function draftNudge(loopId: string) {
  try { return await writeNudge(loopId); } catch (e) { return { ok: false, error: plainError(e) }; }
}

/**
 * Draft a reply now when an API key is set; otherwise ask the next check-in to write one.
 * note = what Kevin typed (a rough note of what to say, or a draft to improve). The reply reads the
 * whole conversation, past emails with the person, Who matters and the calendar (Paper Pb1W).
 */
export async function draftReply(loopId: string, note?: string) {
  try {
    const r = await writeReply(loopId, { note });
    if (r.ok || r.error === "Claude wouldn't draft this one") return r;
    console.error("writeReply", r.error);
  } catch (e) {
    console.error("writeReply", e);
  }
  await queueReply(loopId, note);
  revalidatePath("/");
  return { ok: false, queued: true };
}

/** Opening the app asks for a fresh check-in when the last one is stale. */
export async function openCheck() {
  return checkOnOpen();
}

/** Has a check-in finished since `since`? The client refreshes the page when it has. */
export async function checkDone(since: string | null) {
  const last = await lastRun();
  const done = !!last && (!since || last.getTime() > new Date(since).getTime());
  let briefed = false;
  if (done) {
    // The check-in brought in whatever was new: fold it into the brief.
    const { autoBrief } = await import("@/lib/autobrief");
    briefed = (await autoBrief("check").catch(() => null))?.state === "composed";
    revalidatePath("/");
    revalidatePath("/brief");
  }
  return { done, briefed, last: last?.toISOString() ?? null };
}

/** Coming back online (opening the app, returning to it, or a timed mode running out) refreshes the brief if anything changed. */
export async function autoRefresh(reason: "open" | "expired") {
  const { autoBrief } = await import("@/lib/autobrief");
  const r = await autoBrief(reason).catch((e) => { console.error("auto brief", e); return null; });
  if (r?.state === "composed") { revalidatePath("/"); revalidatePath("/brief"); }
  return r ?? { state: "unchanged" as const };
}

export async function grade(eventId: string, value: "right" | "wrong") {
  const r = await gradeCall(eventId, value, null, "app");
  revalidatePath("/");
  revalidatePath("/away");
  return r;
}

/** Grade an interrupt from its card: worth it, or could have waited (with an optional reason that becomes a lesson). */
export async function gradeInterrupt(eventId: string, value: "right" | "wrong", note?: string | null) {
  const r = await gradeCall(eventId, value, note ?? null, "app");
  revalidatePath("/");
  revalidatePath("/triage");
  revalidatePath("/away");
  return r;
}

/** When briefs arrive: set times, or adapted to the first meeting of the day. */
export async function saveSchedule(formData: FormData) {
  const hhmm = (v: FormDataEntryValue | null, d: string | null) => { const s = String(v ?? ""); return /^\d{2}:\d{2}$/.test(s) ? s : d; };
  const mode = formData.get("mode") === "calendar" ? "calendar" : "set";
  const schedule = {
    mode,
    morning: hhmm(formData.get("morning"), "06:45"),
    evening: formData.get("evening_on") ? hhmm(formData.get("evening"), "17:30") : null,
    weekends: !!formData.get("weekends"),
  };
  const db = sql();
  await db`update profiles set brief_schedule = ${db.json(schedule)} where user_id = ${USER_ID}`;
  revalidatePath("/settings");
  revalidatePath("/");
}

/** The plan for something Kevin is waiting on. read = also look for a deadline in the message, once. */
export async function backPlanAction(loopId: string, read: boolean) {
  try {
    const { planFor, readOnce } = await import("@/lib/checkback");
    return read ? await readOnce(loopId) : await planFor(loopId);
  } catch (e) { console.error("backPlan", (e as Error).message); return null; }
}

/** Change when it comes back: a rhythm, a day, a deadline, or his own words. "when" = no date in what he said. */
export async function moveBackAction(loopId: string, m: { said: string } | { every: number } | { day: string } | { deadline: string | null } | { never: true } | { undo: true }): Promise<{ ok: true; closed: boolean; wait: Wait | null; day: string | null } | { ok: false; error: string }> {
  const { dayLabel, deadlineAt, parseSaid, pickedAt } = await import("@/lib/comesback");
  const done = () => { for (const p of ["/", "/brief", "/waiting", "/needs"]) revalidatePath(p); };
  try {
    if ("undo" in m) { await applyAction(loopId, "reopen", "app"); done(); return { ok: true, closed: false, wait: null, day: null }; }
    let said: Said | null;
    if ("said" in m) said = parseSaid(String(m.said).slice(0, 200));
    else if ("every" in m) said = Number.isInteger(m.every) && m.every >= 1 && m.every <= 60 ? { every: m.every } : null;
    else if ("day" in m) said = /^\d{4}-\d{2}-\d{2}$/.test(m.day) ? { at: pickedAt(m.day) } : null;
    else if ("deadline" in m) {
      const t = m.deadline?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
      said = m.deadline === null ? { deadline: null } : t ? { deadline: deadlineAt(t[1], Number(t[2]), Number(t[3])) } : null;
      if (t && said && "deadline" in said && Date.parse(said.deadline!) <= Date.now()) return { ok: false, error: "That time has already passed" };
    } else said = { never: true };
    if (!said) return { ok: false, error: "when" };
    if ("never" in said) { await applyAction(loopId, "done", "app"); done(); return { ok: true, closed: true, wait: null, day: null }; }
    const { moveBack } = await import("@/lib/triage");
    const r = await moveBack(loopId, said);
    if (!r.ok) return r;
    done();
    return { ok: true, closed: false, wait: r.wait, day: r.wait?.day ?? ("at" in said ? dayLabel(said.at) : null) };
  } catch (e) { return { ok: false, error: plainError(e) }; }
}

export async function original(loopId: string) {
  try {
    // On something he's waiting on, the message that matters is the last one, usually his own.
    const [l] = await sql()<{ kind: string }[]>`select kind from loops where id = ${loopId} and user_id = ${USER_ID}`;
    return await loadOriginal(loopId, l?.kind === "they_owe" ? "last" : false);
  } catch (e) { console.error("original", (e as Error).message); return null; }
}

/** The email composer: who it goes to, from which address, signatures, the original's files. */
export async function composeInfo(loopId: string) {
  try { return await composeContext(loopId); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** Send (or schedule) an email from the composer, only to the people Kevin saw on screen. */
export async function sendEmail(loopId: string, input: SendMailInput) {
  try {
    const r = await sendMail(loopId, input);
    revalidatePath("/"); revalidatePath("/brief");
    return r;
  } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** The Slack conversation behind an item, for the panel. */
export async function slackThread(loopId: string) {
  try { return await loadSlackThread(loopId); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** React on a Slack message from the panel. */
export async function slackReact(loopId: string, ts: string, name: string, add: boolean) {
  try { return await reactSlack(loopId, ts, name, add); } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** People to @mention in a Slack reply. */
export async function slackPeople(q: string) {
  try { return await searchSlackPeople(q); } catch { return []; }
}

/** Post Kevin's Slack reply (tapped Post, so confirmed); optionally also to the channel. */
export async function postSlack(loopId: string, text: string, broadcast: boolean) {
  try {
    const r = await sendReply(loopId, text, "", true, { broadcast });
    const now = r.ok && r.later ? await fireNow(loopId).catch(() => false) : false;
    revalidatePath("/"); revalidatePath("/brief");
    return { ...r, now };
  } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** Take back a Send later; the email stays in Gmail drafts. */
export async function unschedule(loopId: string) {
  try { const r = await cancelScheduled(loopId); revalidatePath("/"); return r; } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** Kevin's Later times (Settings > Later). */
export async function saveLater(formData: FormData) {
  const v = laterDefaults({
    later_hours: Number(formData.get("later_hours")),
    evening: String(formData.get("evening") ?? ""),
    morning: String(formData.get("morning") ?? ""),
    weekend: String(formData.get("weekend") ?? ""),
    next_week: String(formData.get("next_week") ?? ""),
  });
  const db = sql();
  await db`update profiles set later_defaults = ${db.json(v)} where user_id = ${USER_ID}`;
  revalidatePath("/settings");
  revalidatePath("/triage");
}

/** Files a rule someone typed under the right heading on What I know. */
function guessKind(rule: string) {
  const r = rule.toLowerCase();
  if (/\b(noise|ignore|don'?t care|never show|keep out|unsubscribe|spam)\b/.test(r)) return "noise";
  if (/\b(can wait|don'?t interrupt|never interrupt|not urgent|hold)\b/.test(r)) return "dont_interrupt";
  if (/\b(interrupt|buzz|ping me|alert me|right away)\b/.test(r)) return "interrupt";
  if (/\b(matters?|important|always tell|vip|tell me)\b/.test(r)) return "matters";
  if (/\b(sign|signature|tone|write|draft|reply as|voice)\b/.test(r)) return "voice";
  return "other";
}

export async function teach(formData: FormData) {
  const rule = String(formData.get("rule") ?? "").trim();
  if (rule.length >= 3) await addLesson(rule, String(formData.get("kind") || guessKind(rule)), "user");
  revalidatePath("/settings");
}

export async function editLesson(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const rule = String(formData.get("rule") ?? "").trim();
  if (id && rule.length >= 3) await sql()`update lessons set rule = ${rule} where id = ${id} and user_id = ${USER_ID}`;
  revalidatePath("/settings");
}

export async function forget(formData: FormData) {
  await forgetLesson(String(formData.get("id")));
  revalidatePath("/settings");
}

export async function gradeEvent(formData: FormData) {
  const id = String(formData.get("id"));
  const grade = String(formData.get("grade"));
  if (grade !== "right" && grade !== "wrong") return;
  const note = String(formData.get("note") ?? "").trim() || null;
  await sql()`update events set grade = ${grade}, grade_note = ${note}, graded_at = now() where id = ${id} and user_id = ${USER_ID}`;
  revalidatePath("/away");
  revalidatePath("/");
}

export async function closeLoop(formData: FormData) {
  const id = String(formData.get("id"));
  await sql()`update loops set status = 'closed', closed_reason = 'Marked done by you', closed_at = now() where id = ${id} and user_id = ${USER_ID}`;
  revalidatePath("/");
}

export async function reportMissed(formData: FormData) {
  const summary = String(formData.get("summary") ?? "").trim();
  if (!summary) return;
  await sql()`insert into events (user_id, type, summary, reason, grade, graded_at)
              values (${USER_ID}, 'missed', ${summary}, 'Reported by you', 'wrong', now())`;
  revalidatePath("/away");
}

/** Add time to the current focus session. */
export async function extendMode(formData: FormData) {
  const minutes = Math.max(5, Number(formData.get("minutes") ?? 15) || 15);
  const db = sql();
  // An open-ended ("until I return") mode has no end time to extend; extending it would quietly turn it into a timed one.
  const [live] = await db<{ planned_until: Date | null }[]>`select planned_until from away_sessions where user_id = ${USER_ID} and ended_at is null limit 1`;
  if (!live?.planned_until) return;
  await db`update away_sessions set planned_until = greatest(coalesce(planned_until, now()), now()) + make_interval(mins => ${minutes}) where user_id = ${USER_ID} and ended_at is null`;
  const [p] = await db<{ mode: string | null; mode_until: Date | null }[]>`update profiles set mode_until = greatest(coalesce(mode_until, now()), now()) + make_interval(mins => ${minutes}) where user_id = ${USER_ID} returning mode, mode_until`;
  if (p?.mode) { const { slackGoQuiet } = await import("@/lib/slackstatus"); await slackGoQuiet(p.mode, p.mode_until).catch(() => null); }
  revalidatePath("/");
}

/**
 * Keep a Focus going once its time is up (Paper Pa1F): Kevin picked "Keep going", or he hasn't answered yet and
 * Focus quietly holds on a little longer. Runs from now, not from the old end. If the check-in already closed the
 * session at its planned end a moment ago, pick that same session back up rather than starting a new one.
 */
export async function keepFocus(formData: FormData) {
  const iso = String(formData.get("until_iso") ?? "");
  const minutes = Math.min(240, Math.max(1, Number(formData.get("minutes") ?? 15) || 15));
  const isoAt = iso ? new Date(iso) : null;
  const target = isoAt && !Number.isNaN(isoAt.getTime()) && isoAt.getTime() > Date.now() ? isoAt : new Date(Date.now() + minutes * 60_000);
  const db = sql();
  const [live] = await db<{ id: string; mode: string }[]>`select id, mode from away_sessions where user_id = ${USER_ID} and ended_at is null order by started_at desc limit 1`;
  if (live && live.mode !== "focus") return;
  if (!live) {
    const [revived] = await db<{ id: string }[]>`
      update away_sessions set ended_at = null where id = (
        select id from away_sessions where user_id = ${USER_ID} and mode = 'focus' and ended_at is not null
          and planned_until is not null and ended_at = planned_until and ended_at > now() - interval '20 minutes'
        order by started_at desc limit 1) returning id`;
    if (!revived) return;
  }
  await db`update away_sessions set planned_until = ${target} where user_id = ${USER_ID} and ended_at is null and mode = 'focus'`;
  await db`update profiles set mode = 'focus', mode_until = ${target} where user_id = ${USER_ID}`;
  const { slackGoQuiet } = await import("@/lib/slackstatus");
  await slackGoQuiet("focus", target).catch(() => null);
  revalidatePath("/");
}

/** "Until" as a time today/tomorrow ("18:30") or a date ("2026-12-12", back at 8 AM Pacific). */
function untilFrom(raw: string): Date | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return new Date(`${raw}T08:00:00-08:00`);
  const m = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  let d = new Date(`${today}T${m[1].padStart(2, "0")}:${m[2]}:00-08:00`);
  if (d.getTime() < Date.now()) d = new Date(d.getTime() + 86_400_000);
  return d;
}

export async function setMode(formData: FormData) {
  const mode = String(formData.get("mode") ?? "");
  const minutesRaw = formData.get("minutes");
  const minutes = ["focus", "away"].includes(mode) ? Number(minutesRaw ?? 0) : 0;
  if (["focus", "away", "offline", "vacation"].includes(mode)) {
    const untilRaw = String(formData.get(mode === "vacation" ? "until_date" : mode === "offline" ? "until_time" : "until") ?? "");
    // The picker sends the smart default as an exact time (until_iso); an empty value means "until I'm back".
    const iso = String(formData.get("until_iso") ?? "");
    const isoDate = iso ? new Date(iso) : null;
    const until = untilFrom(untilRaw) ?? (minutes > 0 ? new Date(Date.now() + minutes * 60_000) : isoDate && isoDate.getTime() > Date.now() ? isoDate : null);
    await sql()`update profiles set mode = ${mode}, mode_until = ${until} where user_id = ${USER_ID}`;
    await startAway(mode, until);
    if (formData.has("suggest_small")) {
      const { setSuggestSmall } = await import("@/lib/modes");
      await setSuggestSmall(formData.get("suggest_small") === "on");
    }
    // Started from Start here on home (Pa1I): remember the pick, so the check-in learns what you start with.
    const startKey = String(formData.get("start_key") ?? "");
    if (startKey) {
      const { markStart } = await import("@/lib/starthere");
      await markStart({ key: startKey, title: String(formData.get("work_title") ?? startKey), kind: String(formData.get("start_kind") ?? "task"), choice: "picked" }).catch(() => null);
    }
    // Started from "What next" with a task already chosen.
    const workTitle = String(formData.get("work_title") ?? "").trim();
    if (mode === "focus" && workTitle) {
      const { setWorking } = await import("@/lib/modes");
      await setWorking({ title: workTitle.slice(0, 200), key: String(formData.get("work_key") ?? "") || null, source: String(formData.get("work_source") ?? "") || null, url: String(formData.get("work_url") ?? "") || null });
    }
    // Hand Claude the tasks ticked on the sheet (Paper Pa1A D). Planning each takes a few seconds, so it runs
    // after the response: stepping away is instant, and the check-in starts them all.
    const batch = formData.get("nobatch") ? [] : formData.getAll("handoff").map((v) => { try { return JSON.parse(String(v)); } catch { return null; } }).filter(Boolean);
    if (batch.length && (mode === "away" || mode === "focus")) {
      const { after } = await import("next/server");
      after(async () => { await (await import("@/lib/awaybatch")).handOffBatch(batch).catch(() => 0); });
    }
    const { slackGoQuiet } = await import("@/lib/slackstatus");
    await slackGoQuiet(mode, until).catch(() => null);
  } else {
    const db = sql();
    // "I'm back" (nothing worth catching up on) goes home. Checked again here, in case something just landed.
    const { awayState, catchUpWorth } = await import("@/lib/away");
    const was = formData.get("then") === "brief" ? null : await awayState();
    const home = !!was?.live && was.session.mode !== "focus" && !catchUpWorth(was);
    await db`update profiles set mode = null, mode_until = null where user_id = ${USER_ID}`;
    await endAway();
    const { slackBack } = await import("@/lib/slackstatus");
    await slackBack().catch(() => null);
    // Rewrite the brief if anything changed while away, then open it.
    const { autoBrief } = await import("@/lib/autobrief");
    await autoBrief("back").catch((e) => { console.error("back brief", e); return null; });
    const { after } = await import("next/server");
    after(async () => { await checkOnOpen().catch(() => null); });
    revalidatePath("/away");
    revalidatePath("/");
    revalidatePath("/brief");
    const { redirect } = await import("next/navigation");
    // Left mid-Focus with time left: home shows "Where you were" first (lib/leave.ts). Otherwise the latest brief.
    const resume = await (await import("@/lib/leave")).resumeOffer().catch(() => null);
    if (home && !resume) {
      // Nothing to catch up on counts as caught up, so home doesn't send you to the brief anyway.
      const { cookies } = await import("next/headers");
      (await cookies()).set("bm_seen_at", String(Date.now() + 5000), { path: "/", maxAge: 60 * 60 * 24 * 7, sameSite: "lax" });
    }
    redirect(resume || home ? "/" : "/brief?back");
  }
  revalidatePath("/away");
  revalidatePath("/");
  const { redirect } = await import("next/navigation");
  redirect("/");
}

export async function saveProfile(formData: FormData) {
  // Each form on the settings page sends only its own fields, so only touch what arrived.
  if (formData.has("judgment_md")) {
    const judgment = String(formData.get("judgment_md") ?? "");
    await sql()`update profiles set judgment_md = ${judgment} where user_id = ${USER_ID}`;
  }
  if (formData.has("cooldown_minutes")) {
    const shadow = formData.get("shadow_mode") === "on";
    const cooldown = Math.max(5, Number(formData.get("cooldown_minutes") ?? 30) || 30);
    await sql()`update profiles set shadow_mode = ${shadow}, cooldown_minutes = ${cooldown} where user_id = ${USER_ID}`;
  }
  revalidatePath("/settings");
  revalidatePath("/");
}

export async function makeAudio(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  const [b] = await sql()<{ spoken_text: string | null }[]>`select spoken_text from briefs where id = ${id} and user_id = ${USER_ID}`;
  if (b?.spoken_text) {
    const { synthesize } = await import("@/lib/audio");
    await synthesize(id, b.spoken_text);
  }
  revalidatePath("/");
}

export async function refreshBrief() {
  const { composeBrief } = await import("@/lib/compose");
  // Only write it; the page voices the newest brief in the background and shows "Voicing…" meanwhile.
  // (Voicing here too raced the background voice and left Monday's 8:53 brief with no audio.)
  await composeBrief();
  revalidatePath("/");
  revalidatePath("/brief");
}

export async function testAlert() {
  const { pushToPhone } = await import("@/lib/notify");
  const n = await pushToPhone("Brief Me", "Test alert. This is how I'll reach you when something can't wait.", process.env.PUBLIC_BASE_URL);
  const { redirect } = await import("next/navigation");
  redirect(`/settings?alert=${n > 0 ? "sent" : "failed"}`);
}

export async function subscribePush(sub: { endpoint: string; keys?: Record<string, string> }) {
  const { saveSubscription } = await import("@/lib/notify");
  if (!sub?.endpoint?.startsWith("https://")) return { ok: false };
  try {
    await saveSubscription(sub);
    return { ok: true };
  } catch {
    return { ok: false, why: "setup" };
  }
}

export async function ask(question: string) {
  // "Remind me…", "I need to…": that's something to remember, not a question.
  const { CAPTURE_RE, capture } = await import("@/lib/firewall");
  if (CAPTURE_RE.test(question)) {
    const r = await capture(question, "app");
    revalidatePath("/");
    return r.ok ? { ok: true, answer: `Got it. I'll bring "${r.title}" back at the right time, with a reason.` } : { ok: false, error: r.error };
  }
  // "Have Kelsey look over the preschool options in Notion": a hand-off to a person, with the link found for Kevin.
  const { DELEGATE_RE, startTyped } = await import("@/lib/delegate");
  if (DELEGATE_RE.test(question)) {
    const r = await startTyped(question);
    if (r.ok) return { ok: true, answer: "", delegate: r.loopId, error: undefined as string | undefined };
  }
  // "What's the email for the guy from the Sound deck?": one person, found in Gmail.
  const { PERSON_RE, findPerson } = await import("@/lib/people");
  if (PERSON_RE.test(question)) {
    const r = await findPerson(question).catch(() => null);
    if (r?.ok && r.person) return { ok: true, answer: "", person: r.person, claude: r.claude, error: undefined as string | undefined };
  }
  const { askBrief } = await import("@/lib/ask");
  return askBrief(question);
}

/** Blind shadow test: Kevin picks the right call without knowing which system made it. */
/** A quick check: Kevin says when he should have seen an item; both systems' calls are graded against it. */
export async function answerQuickCheck(runId: string, itemKey: string, pick: "now" | "later" | "never") {
  const { gradeQuickCheck, nextQuickCheck } = await import("@/lib/firewall");
  const r = await gradeQuickCheck(runId, itemKey, pick);
  return { ...r, next: await nextQuickCheck() };
}

/** "Have an agent do it": queued for the next check-in to start. The agent never sends anything for Kevin. */
export async function dispatchItem(loopId: string) {
  const { requestDispatch } = await import("@/lib/firewall");
  const r = await requestDispatch(loopId);
  revalidatePath("/");
  return r;
}

/** Hand-off panel: the specific task, steps and context, drafted before anything starts. */
export async function planHandoffAction(loopId: string) {
  const { planHandoff } = await import("@/lib/handoff");
  return planHandoff(loopId);
}

export async function editHandoffAction(id: string, edit: { toggle?: string; change?: string; place?: string; remember?: boolean; runs?: string; folder?: string; model?: "sonnet" | "opus"; back?: import("@/lib/backto").BackPick }) {
  const { editHandoff } = await import("@/lib/handoff");
  return editHandoff(id, edit);
}

/** A hand-off waiting for an off Mac: run it on the other Mac, or in the cloud, instead. */
export async function moveMacJobAction(id: string, to: string) {
  const { moveTo } = await import("@/lib/macjobs");
  const r = await moveTo(id, to);
  if (r.ok) {
    const { fireAgent } = await import("@/lib/opencheck");
    await fireAgent(id).catch(() => false);
  }
  revalidatePath("/");
  revalidatePath("/brief");
  return r;
}

export async function startHandoffAction(id: string) {
  const { startHandoff } = await import("@/lib/handoff");
  const r = await startHandoff(id);
  revalidatePath("/");
  revalidatePath("/brief");
  return r;
}

export async function dropHandoffAction(id: string) {
  const { dropHandoff } = await import("@/lib/handoff");
  const r = await dropHandoff(id);
  revalidatePath("/");
  return r;
}

/** Kevin's verdict on agent work. This is the dispatch record that earns agents more freedom. */
export async function reviewAgentWork(dispatchId: string, verdict: "accepted" | "edited" | "rejected" | "cancelled") {
  const { reviewDispatch } = await import("@/lib/firewall");
  const r = await reviewDispatch(dispatchId, verdict);
  revalidatePath("/");
  return r;
}

/** What an agent made, to read inside the item panel (live from Notion/GitHub when possible, else the copy the agent saved). */
export async function agentResult(dispatchId: string) {
  const { loadAgentResult } = await import("@/lib/result");
  try { return await loadAgentResult(dispatchId); } catch { return null; }
}

/** Light, dark, or follow the system. Stored in a cookie so the server renders the right theme. */
export async function setTheme(formData: FormData) {
  const { cookies } = await import("next/headers");
  const v = String(formData.get("theme") ?? "");
  const jar = await cookies();
  if (v === "light" || v === "dark") jar.set("bm_theme", v, { maxAge: 60 * 60 * 24 * 365, path: "/", sameSite: "lax" });
  else jar.delete("bm_theme");
  revalidatePath("/", "layout");
}

/** "I'm caught up": remember which brief Kevin finished (this device), then go back to calm. */
export async function caughtUp(formData: FormData) {
  const { cookies } = await import("next/headers");
  const { redirect } = await import("next/navigation");
  const id = String(formData.get("brief") ?? "");
  if (id) (await cookies()).set("bm_seen", id, { path: "/", maxAge: 60 * 60 * 24 * 7, sameSite: "lax" });
  redirect("/");
}

/** Opening the brief counts as reading it (replaces the old "I'm caught up" button): home stops saying "Your brief is ready". */
export async function markBriefSeen(id: string) {
  if (!/^[\w-]{1,64}$/.test(id)) return;
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  jar.set("bm_seen", id, { path: "/", maxAge: 60 * 60 * 24 * 7, sameSite: "lax" });
  // When Kevin last opened a brief: home drops the "While you were away" line once he's read it after coming back.
  jar.set("bm_seen_at", String(Date.now()), { path: "/", maxAge: 60 * 60 * 24 * 7, sameSite: "lax" });
}

// ---------- inbox cleanup (archive + label only; every move can be undone) ----------

export async function cleanupAct(ids: string[], act: "archive" | "keep" | "undo") {
  const { approveCleanup, keepCleanup, undoCleanup } = await import("@/lib/cleanup");
  const fn = act === "archive" ? approveCleanup : act === "keep" ? keepCleanup : undoCleanup;
  let done = 0; let error: string | null = null;
  for (const id of ids.slice(0, 100)) {
    try { await fn(id); done++; } catch (e) { error = plainError(e); }
  }
  revalidatePath("/brief");
  return { ok: !error, done, error };
}

/** Inbox cleanup rules: which kinds of bulk mail Brief Me may clear, and which senders always stay. */
export async function inboxRule(kind: "newsletter" | "receipt" | "notification" | "promo", on: boolean) {
  const { setInboxRule } = await import("@/lib/cleanup");
  try { await setInboxRule(kind, on); } catch { return { ok: false, error: "Couldn't save that rule. Try again in a minute." }; }
  revalidatePath("/brief");
  return { ok: true };
}

export async function inboxClearNow() {
  const { clearBacklog } = await import("@/lib/cleanup");
  try { const n = await clearBacklog(); revalidatePath("/brief"); return { ok: true, n }; }
  catch { return { ok: false, n: 0, error: "Couldn't clear them. Try again in a minute." }; }
}

export async function inboxKeep(sender: string, on: boolean) {
  const { setInboxKeep } = await import("@/lib/cleanup");
  try { await setInboxKeep(sender, on); } catch { return { ok: false, error: "Couldn't save that. Try again in a minute." }; }
  revalidatePath("/brief");
  return { ok: true };
}

export async function saveCleanupMode(formData: FormData) {
  const { setCleanupMode } = await import("@/lib/cleanup");
  await setCleanupMode(String(formData.get("mode") ?? ""));
  revalidatePath("/settings");
  revalidatePath("/brief");
}

// ---------- Who and what matters ----------

const PRIORITIES = ["always", "normal", "keep_out"] as const;
const asPriority = (v: FormDataEntryValue | null) => (PRIORITIES as readonly string[]).includes(String(v)) ? (String(v) as (typeof PRIORITIES)[number]) : undefined;

/** One tap on a suggestion: ✓ keeps it, ✕ dismisses it. Both teach. */
export async function decideKnown(formData: FormData) {
  const { decide } = await import("@/lib/knowledge");
  const id = String(formData.get("id") ?? "");
  const choice = formData.get("d") === "dismiss" ? "dismiss" : "confirm";
  if (id) await decide(id, choice, { priority: asPriority(formData.get("priority")) });
  revalidatePath("/settings");
}

/** Confirm every visible suggestion at once. */
export async function confirmAllKnown(formData: FormData) {
  const { decide } = await import("@/lib/knowledge");
  for (const id of formData.getAll("id").map(String).filter(Boolean)) await decide(id, "confirm");
  revalidatePath("/settings");
}

/** Edit a person or project: who they are, and how much they matter. */
export async function saveKnown(formData: FormData) {
  const { decide } = await import("@/lib/knowledge");
  const id = String(formData.get("id") ?? "");
  if (id) await decide(id, "confirm", { priority: asPriority(formData.get("priority")), note: String(formData.get("note") ?? "") });
  revalidatePath("/settings");
  revalidatePath("/brief");
}

export async function forgetKnownAction(formData: FormData) {
  const { forgetKnown } = await import("@/lib/knowledge");
  await forgetKnown(String(formData.get("id") ?? ""));
  revalidatePath("/settings");
}

/** Add a person or project by typing it ("Sarah Chen, my cofounder"). */
export async function addKnown(formData: FormData) {
  const { suggest } = await import("@/lib/knowledge");
  const kind = formData.get("kind") === "project" ? "project" : "person";
  const raw = String(formData.get("text") ?? "").trim();
  if (raw.length < 2) return;
  const [name, ...rest] = raw.split(/\s*[,:–—-]\s+/);
  const email = name.match(/<?([^\s<>]+@[^\s<>]+)>?/)?.[1];
  await suggest([{ kind, name: name.replace(/<[^>]+>/, "").trim() || email || raw, emails: email ? [email] : [], note: rest.join(", ") || null, priority: asPriority(formData.get("priority")) ?? "always" }], "user", true);
  revalidatePath("/settings");
}

export async function saveAbout(formData: FormData) {
  const { setAbout } = await import("@/lib/knowledge");
  await setAbout(String(formData.get("about") ?? ""), "user");
  revalidatePath("/settings");
}

/** Look at sent mail, calendar and recent items for people and projects that seem to matter. */
export async function findSuggestions() {
  const { suggestFromSignals } = await import("@/lib/knowledge");
  await suggestFromSignals().catch((e) => console.error("suggestFromSignals", e));
  revalidatePath("/settings");
}

/** Pasted notes from ChatGPT (or any assistant) become suggestions. */
export async function importAnswer(formData: FormData) {
  const { importText } = await import("@/lib/knowledge");
  const text = String(formData.get("text") ?? "").trim();
  if (text.length > 20) await importText(text, formData.get("source") === "claude" ? "claude" : "chatgpt").catch((e) => console.error("importText", e));
  revalidatePath("/settings");
}

/** "Who's this?" on any item's person card. */
export async function rememberWho(name: string, email: string | null, note: string, priority: string) {
  const { rememberPerson } = await import("@/lib/knowledge");
  const p = (PRIORITIES as readonly string[]).includes(priority) ? (priority as (typeof PRIORITIES)[number]) : "normal";
  try {
    await rememberPerson(name, email, note || null, p);
  } catch (e) {
    return { ok: false, error: plainError(e) };
  }
  revalidatePath("/brief");
  revalidatePath("/triage");
  revalidatePath("/settings");
  return { ok: true };
}

/**
 * Focus: say what you're working on (a pick, your own words, or no task at all), or check one off.
 * Done marks a task-tool task done here at once and queues the same change in the tool itself, which the
 * check-in makes through the user's own connector (fired right away when it can be).
 */
export async function chooseWork(formData: FormData) {
  const { setWorking, workingDone } = await import("@/lib/modes");
  const op = String(formData.get("op") ?? "pick");
  if (op === "done") {
    const key = String(formData.get("key") ?? "") || null;
    const title = String(formData.get("title") ?? "").trim() || null;
    await workingDone(key);
    const { isReadKey, threadOfKey } = await import("@/lib/readkey");
    if (isReadKey(key)) await (await import("@/lib/reading")).finishRead(threadOfKey(key!), true).catch(() => null);
    else if (!key?.startsWith("own:")) {
      const { markDone } = await import("@/lib/taskdone");
      const r = await markDone(key, title).catch(() => null);
      if (r?.queued) await fireNow().catch(() => false);
    }
  } else if (op === "undo") {
    const { undoDone } = await import("@/lib/taskdone");
    const { workingUndo } = await import("@/lib/modes");
    const source = String(formData.get("source") ?? "");
    const id = String(formData.get("id") ?? "") || null;
    const title = String(formData.get("title") ?? "") || null;
    const r = await undoDone(source, id, title).catch(() => false);
    await workingUndo(id ? `task:${id}` : null, title);
    // Only a task in another tool needs the check-in to put it back there.
    if (r && (await (await import("@/lib/taskdone")).pendingWrites().catch(() => [])).length) await fireNow().catch(() => false);
  } else if (op === "none") await setWorking({ title: "", none: true });
  else {
    const title = String(formData.get("title") ?? "").trim().slice(0, 200);
    if (title) await setWorking({ title, own: op === "own" || formData.get("own") === "1", key: String(formData.get("key") ?? "") || null, source: String(formData.get("source") ?? "") || null, url: String(formData.get("url") ?? "") || null });
  }
  revalidatePath("/");
}

/**
 * Focus (Paper Pa1Q): add a task to the set you're working on, or drop one. In a calendar block the block's own task
 * list changes; otherwise the set lives on this Focus session. Nothing picked yet: the task you add becomes what you're on.
 */
export async function pickSet(formData: FormData) {
  const { getWorking, setPicked, setWorking } = await import("@/lib/modes");
  const op = String(formData.get("op") ?? "add");
  const block = String(formData.get("block") ?? "") || null;
  const num = (v: FormDataEntryValue | null) => { const n = Number(v ?? ""); return Number.isFinite(n) && n > 0 ? n : null; };
  const task = {
    key: String(formData.get("key") ?? ""), title: String(formData.get("title") ?? "").trim().slice(0, 200),
    url: String(formData.get("url") ?? "") || null, source: String(formData.get("source") ?? "") || null, minutes: num(formData.get("minutes")),
  };
  if (!task.title) return;
  if (!task.key) task.key = `own:${task.title}`;
  if (block) {
    const b = await import("@/lib/blocks");
    if (op === "remove") {
      const held = (await b.heldToday().catch(() => [])).find((h) => h.id === block);
      if (held) await b.setBlockTasks(block, held.tasks.map((t) => t.key).filter((k) => k !== task.key));
    } else await b.addBlockTask(block, task);
  } else {
    const w = await getWorking();
    if (op === "add" && (!w?.title || w.none)) {
      await setWorking({ title: task.title, key: task.key, source: task.source, url: task.url });
      await setPicked([task]);
    } else {
      const cur = w?.title && !w.none ? { key: w.key || `own:${w.title}`, title: w.title, url: w.url ?? null, source: w.source ?? null, minutes: num(formData.get("curMinutes")) } : null;
      const now = w?.picked?.length ? w.picked : cur ? [cur] : [];
      const next = op === "remove" ? now.filter((t) => t.key !== task.key && t.title !== task.title)
        : now.some((t) => t.key === task.key || t.title === task.title) ? now : [...now, task].slice(0, 12);
      await setPicked(next);
    }
  }
  revalidatePath("/");
}

/** Away: turn "Suggest something small" on or off. Remembered for next time. */
export async function toggleSuggestSmall(formData: FormData) {
  const { setSuggestSmall } = await import("@/lib/modes");
  await setSuggestSmall(formData.get("on") === "1");
  revalidatePath("/");
}

/** /learn: answer a who-matters guess in one tap. A note, when given, says who they are. */
export async function answerGuess(id: string, priority: "always" | "normal" | "keep_out" | "dismiss", note?: string | null) {
  const { decide } = await import("@/lib/knowledge");
  const r = priority === "dismiss" ? await decide(id, "dismiss") : await decide(id, "confirm", { priority, ...(note?.trim() ? { note } : {}) });
  revalidatePath("/learn");
  return r;
}

/** /learn: Undo on a rule Brief Me learned. It stops being followed from the next run. */
export async function undoLesson(id: string) {
  await forgetLesson(id);
  revalidatePath("/learn");
  return { ok: true };
}

/** Music in modes (Spotify). Pause / play / pick from the mode screen; defaults from Settings. */
export async function musicAction(formData: FormData) {
  const m = await import("@/lib/spotify");
  const op = String(formData.get("op") ?? "");
  const mode = String(formData.get("mode") ?? "focus");
  if (op === "pause") await m.musicPause();
  else if (op === "play") await m.musicPlay(mode);
  revalidatePath("/");
}

/** Pick from the Focus screen: plays now and becomes this mode's default. */
export async function musicPick(mode: string, choice: unknown) {
  const { cleanChoice, musicPlay } = await import("@/lib/spotify");
  const c = cleanChoice(choice);
  if (!c) return;
  await musicPlay(String(mode), c);
  revalidatePath("/");
}

/** Pick from Settings: just saves the default (null = no music). */
export async function musicSet(which: string, choice: unknown) {
  if (which !== "focus" && which !== "away" && which !== "reading" && which !== "triage") return;
  const { cleanChoice, setDefault } = await import("@/lib/spotify");
  await setDefault(which, choice ? cleanChoice(choice) : null);
  revalidatePath("/settings");
}

export async function musicAuto(on: boolean) {
  const { setAuto } = await import("@/lib/spotify");
  await setAuto(!!on);
  revalidatePath("/settings");
}

export async function musicSearch(q: string, kind: "playlist" | "album") {
  const { searchMusic } = await import("@/lib/spotify");
  return searchMusic(String(q).slice(0, 100), kind === "album" ? "album" : "playlist").catch(() => []);
}

export async function musicLists() {
  const { myPlaylists } = await import("@/lib/spotify");
  return myPlaylists().catch(() => []);
}

/** Null = connect Spotify again to see them. */
export async function musicAlbums() {
  const { myAlbums } = await import("@/lib/spotify");
  return myAlbums().catch(() => []);
}

export async function musicDisconnect() {
  const { disconnectSpotify } = await import("@/lib/spotify");
  await disconnectSpotify();
  revalidatePath("/settings");
}

/** Everything the Step away sheet needs: the likely mode and smart ends, from the clock and calendar. */
export async function stepAwaySheet(): Promise<import("../away/picker").PickerProps> {
  const { smallThings, smartDefault, suggestSmallOn } = await import("@/lib/modes");
  const { slackStatusReady } = await import("@/lib/slackstatus");
  const tz = "America/Los_Angeles";
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: tz });
  const dow = new Date(new Date().toLocaleString("en-US", { timeZone: tz })).getDay();
  const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }));
  const [d, small, things] = await Promise.all([smartDefault(), suggestSmallOn(), smallThings()]);
  return {
    stamp: new Date().toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: tz }),
    initial: d.mode,
    focus: { until: d.focus.until.toISOString(), label: d.focus.label, reason: d.focus.reason },
    away: { until: d.away.until ? d.away.until.toISOString() : "", label: d.away.label, reason: d.away.reason },
    tomorrow: day(1), nextMonday: day(((8 - dow) % 7) || 7), suggestSmall: small, slackReady: slackStatusReady(),
    evening: hour >= 17 || hour < 6, smallN: things.length, smallEx: things[0]?.title ?? null,
  };
}

// ---------- Hand to a person (lib/delegate.ts). Nothing goes out until Kevin taps Send. ----------

const delegateDone = () => { revalidatePath("/"); revalidatePath("/brief"); revalidatePath("/waiting"); };

export async function openDelegateAction(loopId: string, person?: import("@/lib/delegate").Person | null) {
  const { openDelegate } = await import("@/lib/delegate");
  try { return await openDelegate(loopId, person ?? null); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** Triage Hand off menu: who took things from the same sender before. History only, no model call. */
export async function handoffHintsAction(loopIds: string[]) {
  const { handoffHints } = await import("@/lib/delegate");
  try { return await handoffHints(loopIds); } catch { return {}; }
}

export async function trackDelegateAction(loopId: string) {
  const { trackDelegate } = await import("@/lib/delegate");
  try { return await trackDelegate(loopId); } catch (err) { return { ok: false as const, error: plainError(err) }; }
}

export async function editDelegateAction(id: string, e: { person?: { name: string; email: string | null; missive_id: string | null; note: string | null }; note?: string; channel?: "email" | "missive"; quiet_at?: string; done_when?: string; link?: string | null; pick?: { title: string; url: string; source: "notion" | "gmail" | "link"; detail: string | null }; nudge_auto?: number }) {
  const { editDelegate } = await import("@/lib/delegate");
  try { return await editDelegate(id, e); } catch (err) { return { ok: false as const, error: plainError(err) }; }
}

export async function sendDelegateAction(id: string) {
  const { sendDelegate } = await import("@/lib/delegate");
  try { const r = await sendDelegate(id); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function dropDelegateAction(id: string) {
  const { dropDelegate } = await import("@/lib/delegate");
  try { return await dropDelegate(id); } catch (err) { return { ok: false as const, error: plainError(err) }; }
}

export async function closeDelegateAction(id: string) {
  const { closeDelegate } = await import("@/lib/delegate");
  try { const r = await closeDelegate(id); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function waitLongerAction(id: string, until?: string) {
  const { waitLonger } = await import("@/lib/delegate");
  try { const r = await waitLonger(id, until); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function takeBackAction(id: string) {
  const { takeBack } = await import("@/lib/delegate");
  try { const r = await takeBack(id); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function draftNudgeForAction(id: string, style: "nudge" | "firmer" | "text" = "nudge") {
  const { draftNudgeFor } = await import("@/lib/delegate");
  try { return await draftNudgeFor(id, style); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** Search box in Hand to a person: Notion and Gmail results, grouped by source. Read only. */
export async function searchSourcesAction(q: string) {
  const { searchSources } = await import("@/lib/delegatefind");
  try { return { ok: true as const, groups: await searchSources(q) }; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function anotherWeekAction(id: string) {
  const { anotherWeek } = await import("@/lib/delegate");
  try { const r = await anotherWeek(id); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function followUpAction(id: string, text: string) {
  const { followUp } = await import("@/lib/delegate");
  try { const r = await followUp(id, text); delegateDone(); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

// ---------- Behind the scenes (FYI): kept-out mail ----------

const fyiSafe = async <T,>(f: () => Promise<T>) => {
  try { const r = await f(); revalidatePath("/brief"); return { ok: true as const, r }; }
  catch (e) { return { ok: false as const, error: plainError(e) }; }
};
/** The email itself, as it was sent. */
export async function fyiMail(id: string) {
  try { return { ok: true as const, mail: await fyi.mailBody(id).catch(() => null) }; }
  catch (e) { return { ok: false as const, error: plainError(e, "Couldn't load that email") }; }
}
export async function fyiArchive(id: string) { return fyiSafe(() => fyi.archiveOne(id)); }

// ---------- Why each call was made, and what a correction teaches (lib/calls.ts, Paper Pa1Z) ----------

/** Dismiss › Wrong call: what to call emails like this one. */
export async function likeAction(loopId: string) { try { return await calls.likeLoop(loopId); } catch { return null; } }

/** None of these refresh the page: triage moves on by itself, and the panel stays open on what it says. */
const askSafe = async <T,>(f: () => Promise<T>) => {
  try { return { ok: true as const, r: await f() }; } catch (e) { return { ok: false as const, error: plainError(e) }; }
};
/** Wrong call on something kept out: it's in the brief, and emails like it will be too. The panel refreshes the page when it closes. */
export async function wrongCallAction(id: string) { return askSafe(() => calls.wrongCall(id)); }
export async function wrongScopeAction(id: string, w: calls.Wrong, from: calls.Scope, to: calls.Scope) { return askSafe(() => calls.wrongScope(id, w, from, to)); }
export async function undoWrongAction(id: string, w: calls.Wrong, scope: calls.Scope) { return askSafe(() => calls.undoWrong(id, w, scope)); }
export async function bringThisAction(id: string) {
  return askSafe(async () => {
    const { loopId } = await calls.bringThis(id);
    const { loadRow } = await import("@/lib/today");
    const row = await loadRow(loopId);
    if (!row) throw new Error("That one is gone");
    return row;
  });
}
export async function bringMoreAction(id: string) { return askSafe(() => calls.bringMore(id)); }
export async function keepTheseAction(id: string) { return askSafe(() => calls.keepThese(id)); }
export async function skipAskAction(id: string) { return askSafe(() => calls.skipAsk(id)); }
export async function undoAskAction(id: string, lesson: string | null) { return askSafe(() => calls.undoAsk(id, lesson)); }
export async function answerReadingAction(id: string, yes: boolean) { return askSafe(() => calls.answerReading(id, yes)); }
export async function undoReadingAction(id: string, yes: boolean) { return askSafe(() => calls.undoReading(id, yes)); }

/** Settings > Sorting: which system sorts the day (the Phase 2 kill switch). */
export async function savePipeline(formData: FormData) {
  const { setPipeline } = await import("@/lib/pipeline");
  const v = String(formData.get("pipeline") ?? "");
  if (v !== "agent" && v !== "shadow" && v !== "code") return;
  await setPipeline(v);
  revalidatePath("/settings");
}

/** /learn: turn a code rule off (undo) or back on. */
export async function toggleRule(id: string, active: boolean) {
  const { setRule } = await import("@/lib/rules");
  await setRule(id, active);
  revalidatePath("/learn");
}

/* Meeting prep (app/prep.tsx) */
export async function openPrepAction(id: string) {
  const { prep } = await import("@/lib/prep");
  return prep(id);
}
export async function askPrepAction(id: string, q: string) {
  const { askPrep } = await import("@/lib/prep");
  return askPrep(id, q);
}
export async function addToPrepAction(id: string, line: string) {
  const { addToPrep, prep } = await import("@/lib/prep");
  await addToPrep(id, line);
  revalidatePath("/calendar");
  return prep(id);
}
export async function prepChaptersAction(id: string) {
  const { prepChapters } = await import("@/lib/prep");
  return prepChapters(id);
}
export async function setPrepLead(minutes: number | null) {
  const m = minutes == null ? null : Math.max(2, Math.min(30, Math.round(minutes)));
  await sql()`update profiles set prep_lead_min = ${m} where user_id = ${USER_ID}`;
  revalidatePath("/settings");
  revalidatePath("/");
}
/** Back to focus from the prep view: focus again until the call starts. */
export async function focusUntilCall(startIso: string) {
  const until = new Date(startIso);
  if (until.getTime() - Date.now() < 60_000) return;
  await sql()`update profiles set mode = 'focus', mode_until = ${until} where user_id = ${USER_ID}`;
  await startAway("focus", until);
  revalidatePath("/");
}
/** Switching from focus to the prep view for a call: end focus quietly (no redirect; the prep view stays). */
export async function endFocusForPrep() {
  const db = sql();
  const [p] = await db<{ mode: string | null }[]>`select mode from profiles where user_id = ${USER_ID}`;
  if (p?.mode !== "focus") return;
  await db`update profiles set mode = null, mode_until = null where user_id = ${USER_ID}`;
  await endAway();
  const { slackBack } = await import("@/lib/slackstatus");
  await slackBack().catch(() => null);
  revalidatePath("/");
}
export async function savePrepLead(formData: FormData) {
  const on = formData.get("prep_on") === "on";
  await setPrepLead(on ? Number(formData.get("prep_lead") ?? 10) || 10 : null);
}

/** Where a confirmed reply is: still on its way, delivered, or stuck (with why). Read-only; the Reply card polls it. */
export async function deliveryState(loopId: string): Promise<{ state: "pending" | "delivered" | "failed" | "unknown"; error?: string; url?: string; canUndo?: boolean }> {
  try {
    const [r] = await sql()<{ c: Record<string, string> | null }[]>`select context as c from loops where id = ${loopId} and user_id = ${USER_ID}`;
    const c = r?.c ?? {};
    const err = c.session_reply_error || c.slack_post_error || c.comment_post_error;
    if (err) return { state: "failed", error: err };
    if (c.session_reply === "pending" || c.slack_post === "pending" || c.comment_post === "pending") return { state: "pending", canUndo: true };
    if (c.session_reply === "sending" || c.slack_post === "sending" || c.comment_post === "sending") return { state: "pending", canUndo: false };
    if (c.draft_save === "sent") return { state: "delivered", url: c.slack_permalink || undefined };
    return { state: "unknown" };
  } catch {
    return { state: "unknown" };
  }
}

/** Kevin pressed Undo on a confirmed reply. Works until the run claims it. */
export async function undoReply(loopId: string) {
  try {
    const r = await undoDelivery(loopId);
    revalidatePath("/");
    return r;
  } catch (e) {
    return { ok: false, error: plainError(e) };
  }
}

// ---- Goals (Paper Pa16) ------------------------------------------------------------------------
const asPush = (v: FormDataEntryValue | null) => (v === "push" || v === "guard" || v === "light" ? v : undefined);

/** Yes / ✕ on a goal Brief Me proposed, with an optional edit of its name and by-when. */
export async function decideGoalAction(formData: FormData) {
  const { decideGoal } = await import("@/lib/goals");
  const id = String(formData.get("id") ?? "");
  const name = formData.get("name"), by = formData.get("by");
  if (id) await decideGoal(id, formData.get("d") === "dismiss" ? "dismiss" : "confirm", { name: name === null ? undefined : String(name), by: by === null ? undefined : String(by) });
  revalidatePath("/brief"); revalidatePath("/settings");
}

export async function saveGoalAction(formData: FormData) {
  const { editGoal } = await import("@/lib/goals");
  const id = String(formData.get("id") ?? "");
  const get = (k: string) => { const v = formData.get(k); return v === null ? undefined : String(v); };
  if (id) await editGoal(id, { name: get("name"), by: get("by"), moving: get("moving"), push: asPush(formData.get("push")) });
  revalidatePath("/settings"); revalidatePath("/brief");
}

/** "Missing one? Say it how you'd say it to a friend." Saved as the user's own goal. */
export async function addGoalAction(formData: FormData) {
  const { suggestGoals } = await import("@/lib/goals");
  const raw = String(formData.get("text") ?? "").trim();
  if (raw.length < 3) return;
  const m = raw.match(/^(.*?)\s+(?:by|before|in)\s+((?:end of |the end of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|q[1-4]|spring|summer|fall|autumn|winter|next year|this year|\d{4})[a-z]*\.?(?:\s+\d{1,2})?(?:,?\s+\d{4})?)\s*$/i);
  await suggestGoals([{ name: (m ? m[1] : raw).replace(/^(my goal is( to)?|i want to)\s+/i, "").replace(/^./, (c) => c.toUpperCase()), by: m ? m[2] : null, push: "push", evidence: "You told me" }], "user", true);
  revalidatePath("/brief"); revalidatePath("/settings");
}

export async function letGoGoalAction(formData: FormData) {
  const { letGo, keepGoal } = await import("@/lib/goals");
  const id = String(formData.get("id") ?? "");
  if (id) await (formData.get("undo") ? keepGoal(id) : letGo(id));
  revalidatePath("/settings"); revalidatePath("/brief");
}

/** From the goal tag on a row: which goal this feeds (or none), and optionally always for this person. */
export async function setItemGoal(loopId: string, goalId: string | null, always: boolean) {
  const { setLoopGoal } = await import("@/lib/goals");
  const r = await setLoopGoal(loopId, goalId, always);
  revalidatePath("/brief"); revalidatePath("/needs");
  return r;
}

// ---------- Hand off a task from the task tool (lib/taskhand.ts, Paper "Hand off a task (Dec 11)") ----------

/** Give a task its quiet item so the Claude or person panel can open on it. Nothing runs or sends here. */
export async function taskLoopAction(ref: { key: string | null; id: string | null; title: string; source: string | null; url: string | null; minutes?: number | null }) {
  const { loopForTask } = await import("@/lib/taskhand");
  try { return await loopForTask(ref); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** The panel closed: if nothing was started or sent, the task's item goes away again. */
export async function settleTaskLoopAction(loopId: string) {
  const { settleTaskLoop } = await import("@/lib/taskhand");
  await settleTaskLoop(loopId).catch(() => null);
  revalidatePath("/");
  return { ok: true as const };
}

/** Focus: take a task back from Claude. It shows as yours again; Claude's round is dropped. */
export async function takeBackClaudeAction(formData: FormData) {
  const loopId = String(formData.get("loop") ?? "");
  if (!loopId) return;
  const { takeBackFromClaude } = await import("@/lib/taskhand");
  await takeBackFromClaude(loopId).catch(() => null);
  revalidatePath("/");
}

/** A finished task hand-off, to read in the panel. */
export async function taskResultAction(loopId: string) {
  const db = sql();
  const [d] = await db<{ id: string; status: string; result: string | null; result_url: string | null; user_part: string | null; result_title: string | null; plan: import("@/lib/handoff").Plan | null; steps_done: number | null; error: string | null; finished_at: Date | null }[]>`
    select id, status, result, result_url, user_part, result_title, plan, steps_done, error, finished_at from dispatches
    where loop_id = ${loopId} and user_id = ${USER_ID} and status in ('done','failed','accepted','edited') order by created_at desc limit 1`;
  if (!d) return null;
  return { ...d, finished_at: d.finished_at ? new Date(d.finished_at).toISOString() : null };
}

/** Every round of Claude's work on a task, oldest first (lib/followup.ts). */
export async function taskThreadAction(loopId: string) {
  const { roundsFor } = await import("@/lib/followup");
  try { return await roundsFor(loopId); } catch { return null; }
}

/** Kevin replied to Claude on a finished round: the next round starts now with what the last one made. */
export async function replyToClaudeAction(prevId: string, text: string) {
  const { followUp } = await import("@/lib/followup");
  try {
    const r = await followUp(prevId, text);
    revalidatePath("/");
    return r;
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** "Looks right, write the rest" on an outline (lib/followup.ts). */
export async function approveOutlineAction(dispatchId: string) {
  const { approveOutline } = await import("@/lib/followup");
  try {
    const r = await approveOutline(dispatchId);
    if (!r.ok) return r;
    revalidatePath("/");
    const { backSentence } = await import("@/lib/backto");
    const [d] = await sql()<{ back: import("@/lib/backto").Back | null }[]>`select plan->'back' as back from dispatches where id = ${r.id}`;
    return { ok: true as const, when: backSentence(d?.back) };
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** "Read it now" on work that's finished but held until its day (lib/backwork.ts). */
export async function readNowAction(dispatchId: string) {
  const { readNow } = await import("@/lib/backwork");
  // No refresh here: the row that opened it would go away, and the panel with it. The row refreshes when the panel closes.
  try { return await readNow(dispatchId); } catch { return { ok: false as const }; }
}

/** One scheduled task: its runs, its last result and when it shows (lib/sched.ts). */
export async function taskViewAction(key: string) {
  const { getTask } = await import("@/lib/sched");
  return getTask(key);
}
export async function setTaskShowAction(key: string, show: import("@/lib/schedtask").Show) {
  const { setShow } = await import("@/lib/sched");
  return ["changed", "event", "brief", "out"].includes(show) ? setShow(key, show) : null;
}
export async function hushTaskAction(key: string) {
  const { hushTask } = await import("@/lib/sched");
  return hushTask(key);
}

/** Short replies Kevin might send under a finished round. */
export async function replyIdeasAction(dispatchId: string) {
  const { replyIdeas } = await import("@/lib/followup");
  try { return await replyIdeas(dispatchId); } catch { return []; }
}

/** Done on a Claude hand-off: closes it here and learns from the replies (no grading). */
export async function finishThreadAction(dispatchId: string) {
  const { finishThread } = await import("@/lib/followup");
  try { const r = await finishThread(dispatchId); revalidatePath("/"); return r; } catch { return { ok: false as const, error: "Couldn't close it. Try again." }; }
}

export async function undoDoneAction(dispatchId: string) {
  const { undoDone } = await import("@/lib/followup");
  try { const r = await undoDone(dispatchId); revalidatePath("/"); return r; } catch { return { ok: false as const }; }
}

export async function answerLessonAction(dispatchId: string, right: boolean, words?: string) {
  const { answerLesson } = await import("@/lib/followup");
  try { return await answerLesson(dispatchId, right, words); } catch { return { ok: false as const }; }
}

/** Step away sheet: the few tasks Claude could move while you're out (lib/awaybatch.ts). */
export async function awaySuggestAction() {
  const { awaySuggest } = await import("@/lib/awaybatch");
  try { return await awaySuggest(); } catch { return { picks: [], left: null, needYou: 0 }; }
}

/** Settings › Claude and the hand-off panel's "Works in ▾" (lib/places.ts). */
export async function placesAction() {
  const { getPlaces } = await import("@/lib/places");
  return getPlaces();
}
export async function savePlacesAction(projects: import("@/lib/places").Place[]) {
  const { savePlaces } = await import("@/lib/places");
  const saved = await savePlaces(projects);
  revalidatePath("/settings");
  return saved;
}

// ---------- people (Paper Pa1H, Dec 13): no contact list, read live ----------

/** Tap a name: who they are, your threads, your meetings. */
export async function personAction(email: string, name?: string | null) {
  const { personInfo } = await import("@/lib/people");
  try { return await personInfo(email, name); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

/** To / Cc: people you've emailed. */
export async function peopleSearch(q: string) {
  const { searchPeople } = await import("@/lib/people");
  try { return await searchPeople(q); } catch { return []; }
}

/** "Email Ivailo": a new email, not a reply. */
export async function newMailInfo() {
  const { newMailContext } = await import("@/lib/people");
  try { return await newMailContext(); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function sendNewEmail(input: import("@/lib/people").NewMailInput) {
  const { sendNewMail } = await import("@/lib/people");
  try { return await sendNewMail(input); } catch (e) { return { ok: false, error: plainError(e) }; }
}

/** What I know about a person, from the person panel: Always tell me / Use judgment / Keep out. */
export async function setPersonPriority(name: string, email: string, priority: string) {
  return rememberWho(name, email, "", priority);
}

/** One of a person's threads, read in the panel (no item behind it, so files stay in Gmail). */
export async function personThread(threadId: string, account: string | null) {
  const { loadThread } = await import("@/lib/original");
  try { return await loadThread(threadId, account, "last", false); } catch { return null; }
}

/** Start here (Pa1I): a pick was tapped, or skipped from the × menu. */
export async function startMarkAction(p: { key: string; title: string; kind: string; choice: "picked" | "later" | "done" | "week" | "wrong"; note?: string | null; laterUntil?: string | null }) {
  if (!["picked", "later", "done", "week", "wrong"].includes(p.choice)) return { ok: false };
  const { markStart } = await import("@/lib/starthere");
  await markStart(p);
  if (p.choice !== "picked") revalidatePath("/");
  return { ok: true };
}

// ---- Note something from Focus / Away (Paper Pb1K) ----------------------------------------------------------------

export async function noteAction(p: { text: string; via: string; at: string | null; line: string | null }) {
  const { saveNote } = await import("@/lib/notes");
  const r = await saveNote(String(p.text ?? ""), String(p.via ?? "focus"), p.at ?? null, p.line ?? null);
  return r.ok ? { ok: true as const, id: r.id, title: r.title } : { ok: false as const, error: r.error };
}
export async function noteWhenAction(id: string, at: string | null, line: string) {
  const { setNoteWhen } = await import("@/lib/notes");
  await setNoteWhen(id, at, line);
  return { ok: true };
}
export async function noteUndoAction(id: string) {
  const { undoNote } = await import("@/lib/notes");
  await undoNote(id);
  return { ok: true };
}
export async function noteBlockAction(id: string) {
  const { noteToBlock } = await import("@/lib/notes");
  const r = await noteToBlock(id);
  revalidatePath("/");
  return r;
}

/** Focus: what's under the task you're on (its action links, where it came from, the email to read). */
export async function focusContext(key: string, title?: string | null) {
  try { return await (await import("@/lib/focusctx")).focusContext(key, title); } catch (e) { console.error("focusContext", (e as Error).message); return null; }
}

/** What a Claude chat is waiting on: its questions, its whole message, or where it left off (Paper Pa2D). */
export async function claudeAsk(id: string) {
  try { return await (await import("@/lib/claudeask")).loadClaudeAsk(id); } catch (e) { console.error("claudeAsk", (e as Error).message); return null; }
}

/** A Notion page to read in the panel, and its comments (Paper Pa1P F). */
export async function notionPageView(url: string) {
  try { return await (await import("@/lib/notionpage")).loadNotionPage(url); } catch (e) { console.error("notionPageView", (e as Error).message); return { ok: false as const, reason: "error" as const, url }; }
}
export async function notionPageComments(pageId: string, blockIds: string[]) {
  try { return await (await import("@/lib/notionpage")).loadNotionComments(pageId, blockIds); } catch { return []; }
}
/** Only after Kevin presses Comment or Reply in the panel. */
export async function notionAddComment(a: { pageId: string; blockId?: string | null; discussion?: string | null; text: string }) {
  if (!a.text.trim()) return { ok: false as const, error: "Write something first." };
  try { return { ok: true as const, comment: await (await import("@/lib/notionpage")).addNotionComment({ ...a, text: a.text.trim() }) }; }
  catch (e) {
    const m = (e as Error).message;
    return { ok: false as const, error: /\b403\b/.test(m) ? "Notion didn't let Brief Me comment. Turn on Insert comments for the Brief Me integration." : plainError(e) };
  }
}

// ---- Live replies + moving a meeting (Paper Pa1R, Dec 15) ------------------------------------------------

/** The app's poll: answers that came in live since `since` (ms), and whether Kevin is heads-down. Also says the app is on screen. */
export async function liveReplies(since: number) {
  try { const { liveSince } = await import("@/lib/livereply"); return await liveSince(since); } catch { return { held: false, items: [] }; }
}

/** Move it: changes the calendar only now, on Kevin's tap. Optionally posts his one-line reply. */
export async function moveMeetingNow(loopId: string, startIso: string | null, reply: string | null) {
  try {
    const { moveMeeting } = await import("@/lib/meetmove");
    const r = await moveMeeting(loopId, startIso, reply);
    revalidatePath("/"); revalidatePath("/needs"); revalidatePath("/calendar");
    return r;
  } catch (e) { return { ok: false, error: plainError(e) }; }
}

export async function undoMeetingMove(loopId: string) {
  try {
    const { undoMove } = await import("@/lib/meetmove");
    const r = await undoMove(loopId);
    revalidatePath("/"); revalidatePath("/needs"); revalidatePath("/calendar");
    return r;
  } catch (e) { return { ok: false, error: plainError(e) }; }
}

export async function dropMeetingMove(loopId: string) {
  try { const { dropMove } = await import("@/lib/meetmove"); const r = await dropMove(loopId); revalidatePath("/needs"); return r; } catch { return { ok: false }; }
}

// ---------- Missive (Paper Pb1S): read a conversation, comment, reply, close, assign; what's assigned to Kevin ----------

export async function missiveThreadAction(loopId: string) {
  try { return await (await import("@/lib/missive")).threadForLoop(loopId); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveCommentAction(loopId: string, text: string, opts: { unassignMe?: boolean; close?: boolean }) {
  try {
    if (!text.trim()) return { ok: false as const, error: "Write something first." };
    const r = await (await import("@/lib/missive")).commentOn(loopId, text.trim(), opts);
    await applyAction(loopId, "done", "app", { missiveDone: true });
    revalidatePath("/"); revalidatePath("/brief"); revalidatePath("/needs");
    return r;
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveReplyAction(loopId: string, input: { text: string; to: string[]; cc: string[]; all: boolean; close?: boolean }) {
  try {
    if (!input.text.trim()) return { ok: false as const, error: "Write something first." };
    if (!input.to.length) return { ok: false as const, error: "Who should it go to?" };
    const r = await (await import("@/lib/missive")).replyOn(loopId, input);
    await applyAction(loopId, "done", "app", { missiveDone: true });
    revalidatePath("/"); revalidatePath("/brief"); revalidatePath("/needs");
    return r;
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveCloseAction(loopId: string) {
  try {
    const r = await (await import("@/lib/missive")).closeConv(loopId);
    await applyAction(loopId, "done", "app", { missiveDone: true });
    revalidatePath("/"); revalidatePath("/brief"); revalidatePath("/needs");
    return r;
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveAssignAction(loopId: string, userId: string, unassignMe: boolean) {
  try {
    const r = await (await import("@/lib/missive")).assignConv(loopId, userId, unassignMe);
    if (unassignMe) await applyAction(loopId, "done", "app", { missiveDone: true });
    revalidatePath("/"); revalidatePath("/brief"); revalidatePath("/needs");
    return r;
  } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveAssignedAction() {
  try { return await (await import("@/lib/missive")).assignedOverview(); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveCloseManyAction(ids: string[], first: boolean) {
  try { return await (await import("@/lib/missive")).closeMany(ids, first); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

export async function missiveReopenAction() {
  try { return await (await import("@/lib/missive")).reopenBatch(); } catch (e) { return { ok: false as const, error: plainError(e) }; }
}

// ---- Next focus (Paper "Save for next Focus (Dec 18)", Pb1U) -------------------------------------------------

/** Triage › Next focus (F): held for the next focus, up first. Returns where it went for the line under the bar. */
export async function markNextFocusAction(loopId: string, target: string | null = null) {
  const { markNextFocus } = await import("@/lib/nextfocus");
  const r = await markNextFocus(loopId, target).catch((e) => ({ ok: false as const, error: plainError(e) }));
  revalidatePath("/");
  return r;
}
/** Change ▾ under the bar: a later focus instead. */
export async function retargetMarkAction(loopId: string, target: string | null) {
  const { retargetMark } = await import("@/lib/nextfocus");
  const r = await retargetMark(loopId, target).catch(() => ({ ok: false as const, label: null }));
  revalidatePath("/");
  return r;
}
/** Undo, or × at the end of triage: back in triage. */
export async function unmarkAction(loopId: string) {
  const { unmark } = await import("@/lib/nextfocus");
  const r = await unmark(loopId).catch(() => ({ ok: false as const }));
  revalidatePath("/");
  return r;
}
export async function reorderMarksAction(ids: string[]) {
  const { reorderMarks } = await import("@/lib/nextfocus");
  return reorderMarks(ids).catch(() => ({ ok: false as const }));
}
/** "Start a focus now with it" (Change ▾), or "Start the focus now" at the end of triage: focus until the smart end,
 * on the first thing you marked. */
export async function startFocusWithMarks(loopId?: string | null) {
  const { smartDefault, setWorking } = await import("@/lib/modes");
  const nf = await import("@/lib/nextfocus");
  if (loopId) await nf.markNextFocus(loopId, null).catch(() => null);
  const d = await smartDefault();
  const until = d.focus.until;
  await sql()`update profiles set mode = 'focus', mode_until = ${until} where user_id = ${USER_ID}`;
  await startAway("focus", until);
  const all = await nf.marked().catch(() => []);
  const first = all.find((m) => m.id === loopId) ?? all[0];
  if (first) await setWorking({ title: first.title.slice(0, 200), key: `loop:${first.id}`, source: first.source, url: first.url }).catch(() => null);
  const { slackGoQuiet } = await import("@/lib/slackstatus");
  await slackGoQuiet("focus", until).catch(() => null);
  revalidatePath("/");
  return { ok: true as const };
}
/** Settings › Focus. */
export async function saveFocusSettings(formData: FormData) {
  const { focusPrefs, saveFocusPrefs } = await import("@/lib/nextfocus");
  await saveFocusPrefs(focusPrefs({
    next: String(formData.get("next") ?? "") as "any",
    order: String(formData.get("order") ?? "") as "first",
    none: String(formData.get("none") ?? "") as "suggest",
    carry: String(formData.get("carry") ?? "") as "next",
    task_tool: formData.get("task_tool") === "on",
  }));
  revalidatePath("/settings");
  revalidatePath("/");
}

/**
 * Later ▾ on a Focus row (Paper Pa1Y, B). Marked in triage: "next" keeps it held for the focus after this one,
 * "at" brings it back to Needs you at that time, "triage" unmarks it. Returns what Undo needs.
 */
export async function focusLaterAction(loopId: string, choice: "next" | "at" | "triage", iso?: string | null) {
  const nf = await import("@/lib/nextfocus");
  if (choice === "next") await nf.retargetMark(loopId, iso ?? new Date(Date.now() + 60 * 60_000).toISOString());
  else {
    await nf.unmark(loopId);
    if (choice === "at" && iso) await applyAction(loopId, "snooze", "app", { snooze: iso }).catch(() => null);
  }
  revalidatePath("/");
  return { ok: true as const };
}
/** Undo for Later ▾: held for this focus again, at the end of the list. */
export async function focusLaterUndoAction(loopId: string) {
  const nf = await import("@/lib/nextfocus");
  await nf.markNextFocus(loopId, null).catch(() => null);
  revalidatePath("/");
  return { ok: true as const };
}

// ---- Give Claude work from Away (Paper Pa2G) ----------------------------------------------------------------------

export async function awayGiveAction(p: import("@/lib/awaygive").Give) {
  const { give } = await import("@/lib/awaygive");
  try { const r = await give(p); revalidatePath("/"); return r; } catch (e) { return { ok: false as const, error: plainError(e) }; }
}
export async function awayAnswerAction(id: string, q: string, a: string) {
  const { answer } = await import("@/lib/awaygive");
  try { return { ok: await answer(id, q, a) }; } catch { return { ok: false }; }
}
export async function awayWhenAction(id: string, pick: import("@/lib/backto").BackPick) {
  const { setWhen } = await import("@/lib/awaygive");
  try { const back = await setWhen(id, pick); revalidatePath("/"); return back; } catch { return null; }
}
export async function awayStopAction(id: string) {
  const { stop } = await import("@/lib/awaygive");
  try { const ok = await stop(id); revalidatePath("/"); return { ok }; } catch { return { ok: false }; }
}
export async function awayResumeAction(id: string) {
  const { resume } = await import("@/lib/awaygive");
  try { const ok = await resume(id); revalidatePath("/"); return { ok }; } catch { return { ok: false }; }
}
