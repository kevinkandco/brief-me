import { sql, USER_ID } from "./db";
import { momentNow, partOf, ptParts, type Moment, type Part } from "./week";

/**
 * Every spoken brief opens and closes for the moment it's heard: time of day (Pacific), and the
 * situation (back from focus/away/vacation, first brief of the day, or a mid-day refresh), and where
 * in the week it lands (Monday morning, Friday wrap, the weekend; see lib/week.ts).
 * Used by Refresh / "I'm back" (lib/compose.ts) and enforced on the check-in's post_brief.
 */
const TZ = "America/Los_Angeles";
export type { Part };

export function partNow(d = new Date()): Part {
  return partOf(ptParts(d).h);
}

const dur = (ms: number) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} minutes`;
  const h = Math.round(m / 60);
  if (h < 36) return h === 1 ? "about an hour" : `about ${h} hours`;
  const d = Math.round(h / 24);
  return `${d} days`;
};

export type Frame = { open: string; close: string; part: Part; situation: string; moment: Moment; awayFrom: Date | null };

export async function briefFrame(): Promise<Frame> {
  const db = sql();
  const moment = momentNow();
  const part = moment.part;
  const [p] = await db<{ display_name: string | null }[]>`select display_name from profiles where user_id = ${USER_ID}`.catch(() => [] as never[]);
  const name = p?.display_name?.split(" ")[0] ?? "Kevin";
  // Back from an away session in the last 2 hours?
  const [s] = await db<{ mode: string; started_at: Date; ended_at: Date | null }[]>`
    select mode, started_at, ended_at from away_sessions where user_id = ${USER_ID} and ended_at > now() - interval '2 hours'
    order by ended_at desc limit 1`.catch(() => [] as never[]);
  // First brief of the Pacific day?
  const [b] = await db<{ n: number }[]>`
    select count(*)::int as n from briefs where user_id = ${USER_ID}
    and (created_at at time zone ${TZ})::date = (now() at time zone ${TZ})::date`.catch(() => [{ n: 1 }]);
  const first = (b?.n ?? 1) === 0;

  const hello = part === "late" ? `Hi ${name}, you're up late.` : part === "early" ? `Good morning, ${name}. You're up early.` : `Good ${part}, ${name}.`;
  let situation = first ? "first_of_day" : "check";
  let open = hello;
  const wk = moment.key;
  if (s) {
    const away = new Date(s.ended_at!).getTime() - new Date(s.started_at).getTime();
    situation = `back_from_${s.mode}`;
    open += s.mode === "vacation" ? ` Welcome back from vacation. You were gone ${dur(away)}, so here's what matters now.`
      : s.mode === "focus" ? ` Nice focus block. Here's what came in during the last ${dur(away)}.`
      : ` Welcome back. You were offline for ${dur(away)}. Here's what happened.`;
  } else if (wk === "monday_morning") {
    open += first ? " Happy Monday. Here's your weekend in a minute, then your week." : " Quick Monday update.";
  } else if (wk === "friday_wrap") {
    open += first ? " It's Friday, so here's your week wrapped up." : " It's Friday, so here's what's left before the weekend.";
  } else if (wk === "sunday_evening") {
    open += " Here's a quick look at the week ahead.";
  } else if (wk === "weekend") {
    open += ` It's ${moment.weekday}, so I'll keep this short.`;
  } else if (first) {
    open += part === "morning" || part === "early" ? " Here's your day." : part === "afternoon" ? " Here's where your day stands." : " Here's where things stand tonight.";
  } else {
    open += " Quick update.";
  }

  const close = wk === "friday_wrap" ? "That's everything. The rest can wait till Monday. Have a good weekend; I'll keep watch."
    : wk === "weekend" ? `That's everything. Enjoy your ${moment.weekday}; I'll keep watch.`
    : wk === "sunday_evening" ? "That's everything. Enjoy the rest of your Sunday; I'll keep watch."
    : part === "late" ? "That's everything. Nothing here needs you tonight, so get some sleep."
    : part === "evening" ? "That's everything. Enjoy your evening; I'll keep watch."
    : wk === "monday_morning" ? "That's everything. Have a good week; I'll keep watch."
    : part === "afternoon" ? "That's everything. I'll keep watch for the rest of the afternoon."
    : first ? "That's everything. Have a good day; I'll keep watch."
    : "That's everything. I'll keep watch.";
  return { open, close, part, situation, moment, awayFrom: s ? new Date(s.started_at) : null };
}

const GREETING = /^\s*(good (morning|afternoon|evening)|hi\b|hey\b|hello\b|welcome back)/i;
const SIGNOFF = /(keep watch|enjoy your|have a good|get some sleep|good night|that's everything)[^.!?]*[.!?]?\s*$/i;

/** Make sure a brief written elsewhere (the check-in) still opens and closes for the moment. */
export function applyFrame(spoken: string, f: Frame) {
  let t = spoken.trim();
  // Drop a generic opener the frame replaces.
  t = t.replace(/^here'?s where things stand( as of [^.]*)?\.\s*/i, "");
  if (!GREETING.test(t)) t = `${f.open} ${t}`;
  if (!SIGNOFF.test(t)) t = `${t} ${f.close}`;
  return t;
}
