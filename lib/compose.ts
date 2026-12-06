import { createHash } from "node:crypto";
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
  return (await composeBriefIfChanged({ force: true }))!;
}

/** What a brief written right now would say. Its fingerprint covers the content, not the greeting or the time. */
async function buildBrief() {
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

  const kind = frame.situation.startsWith("back_from") ? "back_from_away" : frame.situation === "first_of_day" && frame.part !== "evening" && frame.part !== "late" ? "morning" : "adhoc";
  const fp = createHash("sha1").update(md).digest("hex").slice(0, 16);
  return { kind, headline, md, spoken: spoken.join(" "), fp, top, needs: needs.length, handled: handled.length, frame };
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
    values (${USER_ID}, ${b.kind}, ${b.headline}, ${b.md}, ${b.spoken}, ${db.json({ needs_you: b.needs, handled: b.handled, fp: b.fp })})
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
      and not (source = 'claude' and kind = 'fyi')
    order by first_seen_at desc limit 20`;
}
