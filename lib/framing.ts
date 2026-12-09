import { sql, USER_ID } from "./db";
import { momentNow, partOf, ptParts, type Moment, type Part } from "./week";
import { calendarWhileAway, type Away } from "./calendar";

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

/** "2 hours", "45 minutes": for "over the last …", where "about" reads badly. */
const span = (ms: number) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} minutes`;
  const h = Math.round(m / 60);
  return h === 1 ? "hour" : `${h} hours`;
};

// Blocks you put on your own calendar to protect time aren't where you were.
const BLOCK = /\b(focus|deep work|heads?[- ]down|block(ed)?|hold|busy|do not (book|schedule)|dnd|no meetings|lunch break|commute|travel time)\b/i;
// Things you go and do, said the way a person would: "coffee with Steve", not "Non-Virtual Coffee".
const SOCIAL = /\b(coffee|breakfast|brunch|lunch|dinner|drinks|beers?|walk|hike|run|ride|workout|gym|yoga|tennis|golf|climbing)\b/i;
const ERRAND = /\b(dentist|doctor|haircut|physio|therapy|appointment|massage|vet)\b/i;
const join2 = (xs: string[]) => (xs.length < 2 ? xs[0] ?? "" : `${xs[0]} and ${xs[1]}`);

/** How to name an event in a greeting: "coffee with Steve", "your call with Laura", "the dentist". */
export function greetName(e: Away): string {
  const people = (e.people ?? []).slice(0, 2);
  const title = e.title.trim();
  const named = people.some((p) => title.toLowerCase().includes(p.toLowerCase()));
  const withP = people.length && !named ? ` with ${join2(people)}` : "";
  const social = title.match(SOCIAL)?.[1];
  if (social) return `${social.toLowerCase()}${withP}`;
  const errand = title.match(ERRAND)?.[1];
  if (errand) return `the ${errand.toLowerCase()}`;
  if (/^(call|sync|1:1|one[- ]on[- ]one|meeting|chat|catch[- ]?up|intro)$/i.test(title)) return `your ${title.toLowerCase()}${withP}`;
  // A video call titled with a topic ("Coach") reads as "your Coach call".
  const video = !!e.location && /^https?:|zoom|meet\.google|teams/i.test(e.location);
  if (video && !/\b(call|meeting|sync|chat|interview)\b/i.test(title)) return `your ${title} call${withP}`;
  return `${title}${withP}`;
}

/** The one or two things on your calendar worth greeting you with: where you went and who you saw. */
export function worthGreeting(events: Away[], from: Date, to: Date): Away[] {
  const inside = (e: Away) => {
    if (e.allDay || e.kind === "place" || BLOCK.test(e.title)) return 0;
    const end = e.end ?? new Date(e.start.getTime() + 30 * 60_000);
    return Math.max(0, Math.min(end.getTime(), to.getTime()) - Math.max(e.start.getTime(), from.getTime()));
  };
  const score = (e: Away) => {
    const inPerson = !!e.location && !/^https?:|zoom|meet\.google|teams/i.test(e.location);
    return (e.people?.length ? 4 : 0) + (inPerson || SOCIAL.test(e.title) ? 3 : 0) + (e.kind === "ooo" ? 1 : 0) + inside(e) / 3_600_000;
  };
  return events.filter((e) => inside(e) >= 15 * 60_000 && e.kind !== "ooo")
    .sort((a, b) => score(b) - score(a)).slice(0, 2)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** A night away: left in the evening, back in the morning. */
const overnight = (from: Date, to: Date) => {
  const a = ptParts(from).h, b = ptParts(to).h;
  return to.getTime() - from.getTime() > 6 * 3600_000 && (a >= 17 || a < 3) && b >= 4 && b < 12;
};

/**
 * The welcome-back line. It knows what you were doing from your calendar, so coffee with Steve gets
 * "Hope coffee with Steve went well." instead of "You were offline for about 2 hours."
 * It only says what the calendar had. It never claims Brief Me did anything.
 */
export function welcomeBack(mode: string, from: Date, to: Date, events: Away[]): { text: string; said: Away[] } {
  const ms = to.getTime() - from.getTime();
  if (mode === "vacation") return { text: `Welcome back from vacation. You were gone ${dur(ms)}, so here's what matters now.`, said: [] };
  const said = worthGreeting(events, from, to);
  if (said.length) {
    const names = said.map(greetName);
    return { text: `Welcome back. Hope ${join2(names)} went well. Here's what came in while you were out.`, said };
  }
  if (overnight(from, to)) return { text: "Welcome back. Here's what came in overnight.", said: [] };
  if (mode === "focus") return { text: `Nice focus block. Here's what came in over the last ${span(ms)}.`, said: [] };
  return { text: `Welcome back. You were offline for ${dur(ms)}. Here's what happened.`, said: [] };
}

export type Frame = {
  open: string; close: string; part: Part; situation: string; moment: Moment; awayFrom: Date | null;
  /** Calendar events the greeting already named, so the brief doesn't read them out twice. */
  greeted: Away[];
};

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
  let greeted: Away[] = [];
  const wk = moment.key;
  if (s) {
    const from = new Date(s.started_at), to = new Date(s.ended_at!);
    situation = `back_from_${s.mode}`;
    const cal = s.mode === "vacation" ? { events: [] } : await calendarWhileAway(from, to).catch(() => ({ events: [] as Away[] }));
    const w = welcomeBack(s.mode, from, to, cal.events);
    open += ` ${w.text}`;
    greeted = w.said;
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
  return { open, close, part, situation, moment, awayFrom: s ? new Date(s.started_at) : null, greeted };
}

const GREETING = /^\s*(good (morning|afternoon|evening)|hi\b|hey\b|hello\b|welcome back)/i;
const SIGNOFF = /(keep watch|enjoy your|have a good|get some sleep|good night|that's everything)[^.!?]*[.!?]?\s*$/i;

// Opening sentences of a stock welcome-back, which the calendar-aware one replaces.
const STOCK = [
  /^(good (morning|afternoon|evening)|hi|hey|hello)\b[^.!?]*[.!?]\s*/i,
  /^(welcome back|nice focus|hope [^.!?]* went well)[^.!?]*[.!?]\s*/i,
  /^you were (offline|away|out|gone|heads[- ]down)[^.!?]*[.!?]\s*/i,
  /^here'?s what (came in|happened|matters)[^.!?]*[.!?]\s*/i,
];

/** Make sure a brief written elsewhere (the check-in) still opens and closes for the moment. */
export function applyFrame(spoken: string, f: Frame) {
  let t = spoken.trim();
  // Drop a generic opener the frame replaces.
  t = t.replace(/^here'?s where things stand( as of [^.]*)?\.\s*/i, "");
  // Back from time away with something on the calendar: our greeting knows where you were, so it wins
  // over a stock "Welcome back from focus." written without the calendar.
  if (f.greeted.length && GREETING.test(t)) {
    for (let i = 0; i < 6; i++) {
      const re = STOCK.find((r) => r.test(t));
      if (!re) break;
      t = t.replace(re, "");
    }
    t = `${f.open} ${t}`;
  }
  if (!GREETING.test(t)) t = `${f.open} ${t}`;
  if (!SIGNOFF.test(t)) t = `${t} ${f.close}`;
  return t;
}
