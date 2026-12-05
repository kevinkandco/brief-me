import { sql, USER_ID } from "./db";
import { briefFrame } from "./framing";

const TZ = "America/Los_Angeles";
const time = (d: Date) => new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const who = (c: string | null) => (c ?? "").replace(/^Claude: /, "Claude, on ");
const clean = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").replace(/\.$/, "");

type L = { id: string; title: string; why: string | null; counterparty: string | null; source: string | null; kind: string; urgency: string | null; context: { topic?: string; next?: string; did?: string } | null };

/**
 * Rewrite the brief from what the check-ins have already gathered: open loops, who we're waiting on,
 * what Claude finished, and what was handled quietly. No new scanning happens here (the hourly check-in
 * does that), so this is fast and always matches what the home page shows.
 */
export async function composeBrief() {
  const db = sql();
  const open = await db<L[]>`
    select id, title, why, counterparty, source, kind, urgency, context from loops
    where user_id = ${USER_ID} and kind <> 'they_owe' and (status = 'open' or (status = 'snoozed' and snooze_until <= now()))
    order by case urgency when 'now' then 0 when 'today' then 1 else 2 end, due_at nulls last, first_seen_at limit 30`;
  const waiting = await db<L[]>`
    select id, title, why, counterparty, source, kind, urgency, context from loops
    where user_id = ${USER_ID} and status in ('open','waiting') and kind = 'they_owe' order by first_seen_at limit 8`;
  const finished = await db<{ counterparty: string | null; did: string | null }[]>`
    select counterparty, context->>'did' as did from loops where user_id = ${USER_ID} and source = 'claude' and status = 'closed'
    and closed_at > now() - interval '36 hours' order by closed_at desc limit 4`;
  const handled = await db<{ summary: string }[]>`
    select summary from events where user_id = ${USER_ID} and type = 'handled' and created_at > now() - interval '36 hours' order by created_at desc limit 6`;

  // One item per topic, same as the home page.
  const seen = new Set<string>();
  const needs = open.filter((l) => {
    if (l.source === "claude" && l.kind === "fyi") return false;
    const t = l.context?.topic?.trim().toLowerCase();
    if (!t) return true;
    if (seen.has(t)) return false;
    seen.add(t);
    return true;
  });
  const moving = open.filter((l) => l.source === "claude" && l.kind === "fyi");
  const top = needs.slice(0, 5);
  const now = time(new Date());

  const headline = needs.length ? `${needs.length} ${needs.length === 1 ? "thing needs" : "things need"} you.` : "Nothing needs you.";
  const frame = await briefFrame();
  const spoken: string[] = [frame.open, `As of ${now}, ${headline[0].toLowerCase()}${headline.slice(1)}`];
  const ord = ["First", "Next", "Then", "Also", "And"];
  top.forEach((l, i) => {
    const why = clean(l.why);
    const t = clean(l.title);
    spoken.push(`${ord[i]}, ${/^[A-Z][a-z]/.test(t) && !/^(I|Kate|Claude)\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t}${why ? `. ${why}` : ""}.`);
  });
  if (needs.length > top.length) spoken.push(`There ${needs.length - top.length === 1 ? "is one more" : `are ${needs.length - top.length} more`} on your list.`);
  const wait = [...waiting.map((w) => `${who(w.counterparty) || "someone"} on ${clean(w.title).toLowerCase()}`), ...moving.map((m) => `${who(m.counterparty)}, which is still working`)];
  if (wait.length) spoken.push(`You're waiting on ${wait.slice(0, 3).join("; ")}.`);
  finished.forEach((f) => spoken.push(`${(f.counterparty ?? "Claude").replace(/^Claude: /, "Claude finished ")}${f.did ? `: ${clean(f.did)}` : ""}.`));
  if (handled.length) spoken.push(`I handled the rest. ${handled.map((h) => clean(h.summary)).join(". ")}.`);
  spoken.push(frame.close);

  const md = [
    `## Needs you`,
    ...(top.length ? top.map((l) => `- **${clean(l.title)}**${l.counterparty ? ` (${l.counterparty})` : ""}${l.why ? `. ${clean(l.why)}` : ""}`) : ["- Nothing right now."]),
    ...(wait.length ? [``, `## Waiting on others`, ...wait.map((w) => `- ${w}`)] : []),
    ...(finished.length || handled.length ? [``, `## Handled`, ...finished.map((f) => `- ${(f.counterparty ?? "Claude").replace(/^Claude: /, "Claude finished ")}${f.did ? `: ${clean(f.did)}` : ""}`), ...handled.map((h) => `- ${clean(h.summary)}`)] : []),
  ].join("\n");

  const [row] = await db<{ id: string }[]>`
    insert into briefs (user_id, kind, headline, body_md, spoken_text, stats)
    values (${USER_ID}, ${frame.situation.startsWith("back_from") ? "back_from_away" : frame.situation === "first_of_day" && frame.part !== "evening" && frame.part !== "late" ? "morning" : "adhoc"}, ${headline}, ${md}, ${spoken.join(" ")}, ${db.json({ needs_you: needs.length, handled: handled.length })})
    returning id`;
  if (top.length) await db`select bump_briefs_seen(${top.map((l) => l.id)}::uuid[])`.catch(() => {});
  return row.id;
}

/** Items that arrived after the brief was made, so the player can say whether it's still current. */
export async function sinceBrief(at: Date) {
  return sql()<{ title: string; counterparty: string | null; source: string | null }[]>`
    select title, counterparty, source from loops
    where user_id = ${USER_ID} and first_seen_at > ${at} and status in ('open','waiting')
      and not (source = 'claude' and kind = 'fyi')
    order by first_seen_at desc limit 20`;
}
