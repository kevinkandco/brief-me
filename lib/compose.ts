import { createHash } from "node:crypto";
import { sql, USER_ID } from "./db";
import { briefFrame } from "./framing";
import { awaySentence, calendarWhileAway, phrase, type Away } from "./calendar";
import { ptAt, waitsForMonday, type Chapter, type ChapterKey } from "./week";
import { focusRank, isSlipping, latestFocus, type FocusMark } from "./focus";

const TZ = "America/Los_Angeles";
const who = (c: string | null) => (c ?? "").replace(/^(Claude|Codex): /, "$1, on ");
const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").replace(/\.$/, "");

type Ctx = {
  topic?: string; next?: string; did?: string; change?: string; change_at?: string;
  ahead?: string; meeting?: { start?: string }; conflict?: { when?: string }; promise?: { due?: string };
  focus?: FocusMark; slipping?: { why?: string } | boolean; inferred?: { evidence?: string };
};
type L = {
  id: string; title: string; why: string | null; counterparty: string | null; source: string | null; kind: string; urgency: string | null;
  due_at: Date | null; first_seen_at: Date; last_seen_at: Date; context: Ctx | null;
};
type Part = { key: ChapterKey; title: string; spoken: string[]; md: string[] };

const lower = (t: string) => (/^[A-Z][a-z]/.test(t) && !/^(I|Kate|Claude)\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${xs.length > 2 ? "," : ""} and ${xs[xs.length - 1]}`);
const n = (k: number, one: string, many = `${one}s`) => `${k === 1 ? "one" : k} ${k === 1 ? one : many}`;
const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const urgent = (l: L) => l.urgency === "now" || l.urgency === "today";
const aheadAt = (l: L) => new Date(l.context?.meeting?.start ?? l.context?.conflict?.when ?? l.context?.promise?.due ?? l.due_at ?? "2999-01-01");
const dayName = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
// Closed by Kevin's own tap, vs. closed by Brief Me with evidence (same rule as lib/today.ts).
const KEVIN_RE = "^(Done |Draft approved |Not important \\(you said)";
const byKevin = (reason: string | null) => !!reason && new RegExp(KEVIN_RE).test(reason);
const item = (l: L) => `${lower(clean(l.title))}${clean(l.why) ? `. ${clean(l.why)}` : ""}`;
const bullet = (l: L) => `- **${clean(l.title)}**${l.counterparty ? ` (${l.counterparty})` : ""}${l.why ? `. ${clean(l.why)}` : ""}`;

/**
 * The "Handled" chapter, said once and short: which Claude sessions finished (by name, not their whole
 * report), and a total of what was kept out, instead of reading every "Kept 2 newsletters out" line.
 */
function handledSpoken(finished: { counterparty: string | null }[], handled: { summary: string }[]) {
  const out: string[] = [];
  const names = finished.map((f) => clean((f.counterparty ?? "a session").replace(/^(Claude|Codex): /, "")));
  const agent = finished.every((f) => /^Codex: /.test(f.counterparty ?? "")) ? "Codex" : finished.some((f) => /^Codex: /.test(f.counterparty ?? "")) ? "Claude and Codex" : "Claude";
  if (names.length) out.push(`${agent} finished ${names.length === 1 ? names[0] : `${n(names.length, "session")}: ${list(names)}`}.`);
  let kept = 0;
  const other: string[] = [];
  for (const h of handled) {
    const k = h.summary.match(/^Kept (\d+|one|a|an)\b/i);
    if (k) kept += /^\d+$/.test(k[1]) ? Number(k[1]) : 1;
    else other.push(clean(h.summary));
  }
  if (kept) out.push(`I kept ${n(kept, "low-signal email")} out of your brief.`);
  if (other.length) out.push(`I also handled ${list(other.slice(0, 2).map(lower))}${other.length > 2 ? `, and ${other.length - 2} more` : ""}.`);
  return out.join(" ") || "Nothing else to report.";
}

/**
 * What a brief written right now would say, as chapters. It leads with what changed while you were
 * away, then the top priorities, then the rest, and its shape follows the week (lib/week.ts): Monday
 * morning recaps the weekend and sets up the week, Friday afternoon wraps the week and says what can
 * wait till Monday, the weekend stays light. The fingerprint covers what the brief says, not the
 * greeting, the time, or the "what changed" chapter (which is relative to the last brief by design).
 */
async function buildBrief() {
  const db = sql();
  const frame = await briefFrame();
  const m = frame.moment;
  const open = await db<L[]>`
    select id, title, why, counterparty, source, kind, urgency, due_at, first_seen_at, last_seen_at, context from loops
    where user_id = ${USER_ID} and kind <> 'they_owe' and (status = 'open' or (status = 'snoozed' and snooze_until <= now()))
    order by case urgency when 'now' then 0 when 'today' then 1 else 2 end, due_at nulls last, first_seen_at limit 40`;
  const waiting = await db<L[]>`
    select id, title, why, counterparty, source, kind, urgency, due_at, first_seen_at, last_seen_at, context from loops
    where user_id = ${USER_ID} and status in ('open','waiting') and kind = 'they_owe' order by first_seen_at limit 8`;
  const finished = await db<{ counterparty: string | null; did: string | null }[]>`
    select counterparty, context->>'did' as did from loops where user_id = ${USER_ID} and source in ('claude','codex') and status = 'closed'
    and closed_at > now() - interval '36 hours' order by closed_at desc limit 4`;
  const handled = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'handled' and created_at > now() - interval '36 hours' order by created_at desc limit 6`;
  const [last] = await db<{ created_at: Date }[]>`select created_at from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;

  // What changed is measured from when you were last caught up: the start of your away/focus time, the
  // end of last week on a Monday morning, or else the last brief.
  const lastAt = last ? new Date(last.created_at) : new Date(Date.now() - 24 * 3600_000);
  const ref = frame.awayFrom ?? (m.key === "monday_morning" && frame.situation === "first_of_day" && m.recapFrom ? m.recapFrom : lastAt);
  const resolvedSince = await db<{ title: string; closed_reason: string | null }[]>`
    select title, closed_reason from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${ref}
    order by closed_at desc limit 40`;

  // One item per topic, same as the home page. Meetings to prep, clashes and promises are "coming up".
  const seen = new Set<string>();
  const all = open.filter((l) => {
    if ((l.source === "claude" || l.source === "codex") && l.kind === "fyi") return false;
    const t = l.context?.topic?.trim().toLowerCase();
    if (!t) return true;
    if (seen.has(t)) return false;
    seen.add(t);
    return true;
  });
  // Where to focus: the check-in's picks lead, whatever kind of item they are. Slipping items get their own chapter.
  const focused = (l: L) => focusRank(l.context) !== null;
  const slipping = all.filter((l) => !focused(l) && isSlipping(l.context) && !((l.source === "claude" || l.source === "codex") && l.kind === "fyi"));
  const ahead = all.filter((l) => l.context?.ahead && !focused(l) && !isSlipping(l.context)).sort((a, b) => aheadAt(a).getTime() - aheadAt(b).getTime());
  const needs = all.filter((l) => focused(l) || (!l.context?.ahead && !isSlipping(l.context)))
    .sort((a, b) => (focusRank(a.context) ?? 99) - (focusRank(b.context) ?? 99));
  const focusCall = await latestFocus();
  const moving = open.filter((l) => (l.source === "claude" || l.source === "codex") && l.kind === "fyi");
  const light = waitsForMonday(m);

  const parts: Part[] = [];
  // The few things that matter most right now (said in chapter 2). Computed first so the other chapters
  // don't read the same item out again: Monday's 8:49 brief named Paul's group four times.
  const picked = needs.filter(focused).slice(0, 3);
  const pri = light ? needs.filter((l) => urgent(l) || focused(l)).slice(0, 3) : picked.length ? picked : needs.slice(0, 3);
  // A focus pick says why it was picked, in the check-in's words.
  const why = (l: L) => clean(l.context?.focus?.why) || clean(l.why);
  const priItem = (l: L) => `${lower(clean(l.title))}${why(l) ? `. ${why(l)}` : ""}`;
  const priBullet = (l: L) => `- **${clean(l.title)}**${l.counterparty ? ` (${l.counterparty})` : ""}${why(l) ? `. ${why(l)}` : ""}`;
  const rest = needs.filter((l) => !pri.includes(l));
  const said = new Set(pri.map((l) => l.id));

  // 1. What changed while you were away.
  {
    const fresh = [...needs, ...ahead, ...waiting].filter((l) => new Date(l.first_seen_at) > ref);
    const moved = [...needs, ...ahead, ...waiting].filter((l) => new Date(l.first_seen_at) <= ref && l.context?.change && (!l.context.change_at || new Date(l.context.change_at) > ref));
    const mine = resolvedSince.filter((r) => byKevin(r.closed_reason)).length;
    const auto = resolvedSince.length - mine;
    const title = frame.awayFrom ? "While you were away" : ref === m.recapFrom ? "Over the weekend" : "What changed";
    const when = frame.awayFrom ? "While you were away" : ref === m.recapFrom ? "Over the weekend" : "Since your last brief";
    const sp: string[] = [];
    const md: string[] = [];
    // Where you were: what your calendar had while you were away (or over the weekend).
    if (frame.awayFrom || ref === m.recapFrom) {
      const cal = await calendarWhileAway(ref, new Date()).catch(() => ({ events: [] as Away[] }));
      // The greeting already named where you went ("Hope coffee with Steve went well"), so don't say it again.
      const greeted = new Set(frame.greeted.map((e) => `${e.title}|${e.start.getTime()}`));
      const line = awaySentence(cal.events.filter((e) => !greeted.has(`${e.title}|${e.start.getTime()}`)), frame.awayFrom ? "While you were out" : "Over the weekend");
      if (line) { sp.push(line); md.push(...cal.events.slice(0, 6).map((e) => `- Calendar: ${phrase(e)}`)); }
    }
    if (fresh.length) {
      const unsaid = fresh.filter((l) => !said.has(l.id));
      const inTop = fresh.length - unsaid.length;
      const named = unsaid.slice(0, 3).map((l) => lower(clean(l.title)));
      const tail = inTop ? `${named.length ? `, plus ${inTop === 1 ? "one" : inTop} up top` : `. ${inTop === 1 ? "It's" : "They're"} up top`}` : "";
      sp.push(`${sp.length ? "Meanwhile" : when}, ${n(fresh.length, "new thing")} came in${named.length ? `: ${list(named)}${unsaid.length > 3 ? `, and ${unsaid.length - 3} more` : ""}` : ""}${tail}.`);
      unsaid.slice(0, 3).forEach((l) => said.add(l.id));
      md.push(...fresh.slice(0, 6).map((l) => `- New: ${clean(l.title)}${l.counterparty ? ` (${l.counterparty})` : ""}`));
    }
    moved.slice(0, 2).forEach((l) => { sp.push(`${cap(lower(clean(l.title)))} moved: ${clean(l.context!.change)}.`); md.push(`- Moved: ${clean(l.title)}. ${clean(l.context!.change)}`); });
    if (resolvedSince.length) {
      sp.push(`${cap(n(resolvedSince.length, "thing"))} wrapped up${mine && auto ? `, ${mine} by you and ${auto} without you` : mine ? ", all by you" : " without you"}.`);
      md.push(`- Resolved: ${resolvedSince.length}${mine ? ` (${mine} by you)` : ""}`);
    }
    if (!fresh.length && !moved.length && !resolvedSince.length) {
      sp.push(sp.length ? "Nothing new came in meanwhile." : ref === m.recapFrom ? "It was a quiet weekend. Nothing new came in." : "Nothing new since your last brief.");
      md.push("- Nothing new came in.");
    }
    parts.push({ key: "changed", title, spoken: sp, md });
  }

  // 2. The few things that matter most right now. Moved to the front below: the brief opens with the focus.
  {
    const title = m.key === "friday_wrap" ? "Before the weekend" : light ? "Only if it can't wait" : "Focus";
    const ord = ["First", "Then", "And"];
    const lead = focusCall ? [clean(focusCall.line) + ".", ...(focusCall.spoken ? [clean(focusCall.spoken) + "."] : [])] : [];
    const sp = pri.length
      ? [...lead, pri.length === 1 ? `The one thing that matters most: ${priItem(pri[0])}.` : focusCall ? "Here's where to put your attention." : `The ${pri.length} things that matter most.`, ...(pri.length > 1 ? pri.map((l, i) => `${ord[i]}, ${priItem(l)}.`) : [])]
      : [...lead, m.key === "friday_wrap" ? "Nothing has to happen before the weekend." : light ? "Nothing needs you before Monday." : "Nothing needs you right now."];
    const md = [...(focusCall ? [`_${clean(focusCall.line)}._`] : []), ...(pri.length ? pri.map(priBullet) : ["- Nothing right now."])];
    // Open with the focus: it goes ahead of what changed.
    parts.unshift({ key: "priorities", title, spoken: sp, md });
  }

  // 3. The week: a recap on Friday, a look ahead on Monday morning and Sunday evening.
  if (m.key === "friday_wrap" && m.recapFrom) {
    const [w] = await db<{ mine: number; auto: number; claude: number; quiet: number }[]>`
      select (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${m.recapFrom}
                and closed_reason ~ ${KEVIN_RE})::int as mine,
             (select count(*) from loops where user_id = ${USER_ID} and status in ('closed','dropped') and closed_at > ${m.recapFrom}
                and coalesce(closed_reason, '') !~ ${KEVIN_RE})::int as auto,
             (select count(*) from loops where user_id = ${USER_ID} and source in ('claude','codex') and status = 'closed' and closed_at > ${m.recapFrom})::int as claude,
             (select count(*) from events where user_id = ${USER_ID} and type = 'handled' and created_at > ${m.recapFrom})::int as quiet`;
    const sp = [
      w && (w.mine || w.auto) ? `This week you closed ${n(w.mine, "thing")}, and ${n(w.auto, "more")} wrapped up without you.` : "It was a quiet week.",
      ...(w?.claude ? [`Claude finished ${n(w.claude, "task")}.`] : []),
      ...(w?.quiet ? [`I handled ${n(w.quiet, "thing")} quietly so you didn't have to.`] : []),
      needs.length ? `${cap(n(needs.length, "thing"))} ${needs.length === 1 ? "is" : "are"} still open going into next week.` : "Nothing is rolling into next week.",
    ];
    parts.push({ key: "week", title: "Your week", spoken: sp, md: [`- You closed ${w?.mine ?? 0}; ${w?.auto ?? 0} wrapped up without you`, ...(w?.claude ? [`- Claude finished ${w.claude}`] : []), ...(w?.quiet ? [`- Handled quietly: ${w.quiet}`] : []), `- Still open: ${needs.length}`] });
  } else if (m.key === "monday_morning" || m.key === "sunday_evening") {
    const horizon = Date.now() + 7 * 86_400_000;
    const coming = [...ahead, ...needs.filter((l) => l.due_at)].filter((l) => aheadAt(l).getTime() < horizon).sort((a, b) => aheadAt(a).getTime() - aheadAt(b).getTime()).slice(0, 4);
    const fresh = coming.filter((l) => !said.has(l.id));
    const sp = fresh.length
      ? [`${coming.length > fresh.length ? "Also this week" : "This week"}: ${fresh.map((l) => `${dayName(aheadAt(l))}, ${lower(clean(l.title))}`).join("; ")}.`]
      : [coming.length ? "Nothing else this week needs prep yet." : "Nothing on the calendar this week needs prep yet."];
    fresh.forEach((l) => said.add(l.id));
    if (m.key === "monday_morning" && pri.length > 1) sp.push("If you only get to one thing today, make it the first one.");
    parts.push({ key: "week", title: "Your week ahead", spoken: sp, md: coming.length ? coming.map((l) => `- ${dayName(aheadAt(l))}: ${clean(l.title)}`) : ["- Nothing needs prep yet."] });
  }

  // 4. Coming up: today on a weekday, the weekend on a Friday.
  if (m.key === "weekday") {
    const soon = ahead.filter((l) => aheadAt(l).getTime() < Date.now() + 36 * 3600_000).slice(0, 3);
    if (soon.length) parts.push({ key: "ahead", title: "Coming up", spoken: [`Coming up: ${soon.map((l) => lower(clean(l.title))).join("; ")}.`], md: soon.map(bullet) });
  } else if (m.key === "friday_wrap") {
    const monday = ptAt(new Date(), -3, 0).getTime(); // Friday → Monday 12 AM Pacific
    const wknd = ahead.filter((l) => aheadAt(l).getTime() < monday).slice(0, 3);
    parts.push({ key: "ahead", title: "This weekend", spoken: [wknd.length ? `This weekend: ${wknd.map((l) => `${dayName(aheadAt(l))}, ${lower(clean(l.title))}`).join("; ")}.` : "Nothing's on your calendar this weekend."], md: wknd.length ? wknd.map((l) => `- ${dayName(aheadAt(l))}: ${clean(l.title)}`) : ["- Nothing on the calendar."] });
  }

  // 4b. Slipping: tasks and threads going stale, said once and short.
  if (slipping.length && m.key !== "weekend") {
    const unsaid = slipping.filter((l) => !said.has(l.id)).slice(0, 3);
    const note = (l: L) => { const sl = l.context?.slipping; return clean(typeof sl === "object" && sl ? sl.why : l.context?.inferred?.evidence); };
    if (unsaid.length) parts.push({ key: "slipping", title: "Slipping", spoken: [`Slipping: ${list(unsaid.map((l) => lower(clean(l.title))))}.`], md: slipping.slice(0, 6).map((l) => `- **${clean(l.title)}**${note(l) ? `. ${note(l)}` : ""}`) });
  }

  // 5. The rest of the list: "can wait till Monday" at the end of the week.
  if (rest.length) {
    const unsaid = rest.filter((l) => !said.has(l.id));
    const names = unsaid.slice(0, 2).map((l) => lower(clean(l.title)));
    parts.push(light
      ? { key: "later", title: "Can wait till Monday", spoken: [`${cap(n(rest.length, "thing"))} can wait till Monday${names.length ? `, like ${list(names)}` : ""}.`], md: rest.slice(0, 8).map((l) => `- ${clean(l.title)}`) }
      : { key: "later", title: "Also on your list", spoken: [names.length ? `Also on your list: ${list(names)}${rest.length > names.length ? `, plus ${rest.length - names.length} more` : ""}.` : `${cap(n(rest.length, "more thing"))} ${rest.length === 1 ? "is" : "are"} on your list.`], md: rest.slice(0, 8).map(bullet) });
  }

  // 6. Waiting on others, and 7. what was handled. The weekend skips the detail.
  const wait = [...waiting.map((w) => `${who(w.counterparty) || "someone"} on ${clean(w.title).toLowerCase()}`), ...moving.map((x) => `${who(x.counterparty)}, which is still working`)];
  if (wait.length && m.key !== "weekend" && m.key !== "sunday_evening") {
    parts.push({ key: "waiting", title: "Waiting on others", spoken: [`You're waiting on ${wait.slice(0, 3).join("; ")}.`], md: wait.map((w) => `- ${w}`) });
  }
  const done = [...finished.map((f) => `${(f.counterparty ?? "Claude").replace(/^(Claude|Codex): /, "$1 finished ")}${f.did ? `: ${clean(f.did)}` : ""}`), ...handled.map((h) => clean(h.summary))];
  if (done.length) {
    parts.push(light
      ? { key: "handled", title: "Handled", spoken: [`I handled ${n(done.length, "thing")} quietly.`], md: done.map((d) => `- ${d}`) }
      : { key: "handled", title: "Handled", spoken: [handledSpoken(finished, handled)], md: done.map((d) => `- ${d}`) });
  }

  const headline = needs.length ? `${needs.length} ${needs.length === 1 ? "thing needs" : "things need"} you.` : "Nothing needs you.";

  // Spoken text and chapter marks. The greeting rides with the first chapter, the sign-off with the last.
  let spoken = frame.open;
  const chapters: Chapter[] = parts.map((p, i) => {
    const start = i === 0 ? 0 : spoken.length + 1;
    spoken += ` ${p.spoken.join(" ")}`;
    return { key: p.key, title: p.title, start };
  });
  spoken += ` ${frame.close}`;
  chapters.forEach((c) => { c.frac = c.start / spoken.length; });

  const md = parts.map((p) => [`## ${p.title}`, ...p.md].join("\n")).join("\n\n");
  const stable = [m.key, ...parts.filter((p) => p.key !== "changed").map((p) => [`## ${p.title}`, ...p.md].join("\n"))].join("\n");

  const kind = frame.situation.startsWith("back_from") ? "back_from_away" : frame.situation === "first_of_day" && frame.part !== "evening" && frame.part !== "late" ? "morning" : "adhoc";
  const fp = createHash("sha1").update(stable).digest("hex").slice(0, 16);
  return { kind, headline, md, spoken, fp, top: pri.length ? pri : needs.slice(0, 3), needs: needs.length, handled: handled.length, frame, chapters };
}

/**
 * Rewrite the brief from what the check-ins have already gathered: open loops, who we're waiting on,
 * what Claude finished, and what was handled quietly. No new scanning happens here (the hourly check-in
 * does that), so this is fast and always matches what the home page shows.
 */
export async function composeBrief() {
  return (await composeBriefIfChanged({ force: true }))!;
}

/**
 * Save a new brief, unless it would say the same thing as the latest one. Returns the new brief's id,
 * or null when nothing changed. Only the content counts: a new greeting or time alone is never worth
 * a new brief (or a new ElevenLabs voicing).
 */
export async function composeBriefIfChanged({ force = false } = {}): Promise<string | null> {
  const db = sql();
  const b = await buildBrief();
  if (!force) {
    const [last] = await db<{ created_at: Date; fp: string | null }[]>`
      select created_at, stats->>'fp' as fp from briefs where user_id = ${USER_ID} order by created_at desc limit 1`;
    if (last && !(await changedSince(last, b.fp))) return null;
  }
  const [row] = await db<{ id: string }[]>`
    insert into briefs (user_id, kind, headline, body_md, spoken_text, stats)
    values (${USER_ID}, ${b.kind}, ${b.headline}, ${b.md}, ${b.spoken}, ${db.json({ needs_you: b.needs, handled: b.handled, fp: b.fp, moment: b.frame.moment.key, chapters: b.chapters as never })})
    returning id`;
  if (b.top.length) await db`select bump_briefs_seen(${b.top.map((l) => l.id)}::uuid[])`.catch(() => {});
  return row.id;
}

/**
 * Would a new brief say something the latest one doesn't? Briefs the app wrote carry a fingerprint of
 * their content, so compare that. Briefs the check-in wrote don't, so look for anything that came in,
 * moved or was handled after it was written.
 */
async function changedSince(last: { created_at: Date; fp: string | null }, fp: string) {
  if (last.fp) return last.fp !== fp;
  const at = new Date(last.created_at);
  const [c] = await sql()<{ n: number }[]>`
    select (select count(*) from loops where user_id = ${USER_ID}
              and (first_seen_at > ${at} or closed_at > ${at} or (status in ('open','waiting') and last_seen_at > ${at})))
         + (select count(*) from events where user_id = ${USER_ID} and type = 'handled' and created_at > ${at}) as n`;
  return Number(c?.n ?? 0) > 0;
}

/** Items that arrived after the brief was made, so the player can say whether it's still current. */
export async function sinceBrief(at: Date) {
  return sql()<{ title: string; counterparty: string | null; source: string | null }[]>`
    select title, counterparty, source from loops
    where user_id = ${USER_ID} and first_seen_at > ${at} and status in ('open','waiting')
      and not (source in ('claude','codex') and kind = 'fyi')
    order by first_seen_at desc limit 20`;
}
