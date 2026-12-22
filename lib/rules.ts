import { sql, USER_ID } from "./db";
import { listKnowledge } from "./knowledge";

/**
 * The rules layer: what code settles with no model at all (cost plan, layer 2).
 * Rules come from three places, and each one shows on /learn with an undo:
 *  - keep_out:  people Kevin confirmed as KEEP OUT on What matters → noise
 *  - always:    people Kevin confirmed as ALWAYS → never below today
 *  - learned:   a sender whose last 4+ messages were all filed as noise, and Kevin never asked to see one → noise
 * A rule never settles anything that might be about money, legal or security: those still go to the model.
 */

export type Rule = { id: string; match: string; verdict: "noise" | "matters"; source: string; evidence: string | null; active: boolean; hits: number; last_hit_at: Date | null };

const SENSITIVE = /\b(password|security|sign[- ]?in|verify|verification|invoice|payment|past due|overdue|declined|refund|legal|lawsuit|subpoena|contract|tax|irs|fraud|suspicious|urgent)\b/i;
export const sensitive = (s: string) => SENSITIVE.test(s);

const isAddr = (s: string) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(s);
const isDomain = (s: string) => /^@[^\s@]+\.[a-z]{2,}$/i.test(s);

let cache: { at: number; rules: Rule[] } | null = null;

export async function activeRules(): Promise<Rule[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rules;
  const rules = await sql()<Rule[]>`select id, match, verdict, source, evidence, active, hits, last_hit_at from rules where user_id = ${USER_ID} and active`.catch(() => [] as Rule[]);
  cache = { at: Date.now(), rules };
  return rules;
}

/** The rule that settles mail from this address, if any. Exact address beats domain. */
export async function ruleFor(email: string): Promise<Rule | null> {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const rules = await activeRules();
  const dom = `@${e.split("@")[1] ?? ""}`;
  return rules.find((r) => r.match === e) ?? rules.find((r) => r.match === dom) ?? null;
}

export async function hit(id: string) {
  await sql()`update rules set hits = hits + 1, last_hit_at = now() where id = ${id}`.catch(() => {});
}

/**
 * Rebuild rules from who-matters and from what keeps getting filed as noise. Cheap SQL, run at most a few
 * times a day from the poll. Rules Kevin turned off stay off: they're never re-learned.
 */
export async function compileRules(): Promise<{ added: number; removed: number }> {
  const db = sql();
  const known = (await listKnowledge().catch(() => [])).filter((k) => k.status === "confirmed" && k.kind === "person" && k.priority !== "normal");
  const want = new Map<string, { verdict: "noise" | "matters"; source: string; evidence: string }>();
  for (const k of known) {
    for (const a of [k.key, ...k.aliases].map((x) => x.trim().toLowerCase())) {
      if (!isAddr(a) && !isDomain(a)) continue;
      want.set(a, k.priority === "keep_out"
        ? { verdict: "noise", source: "keep_out", evidence: `You marked ${k.name} as keep out` }
        : { verdict: "matters", source: "always", evidence: `You said always tell you about ${k.name}` });
    }
  }
  let added = 0;
  for (const [match, r] of want) {
    const res = await db`insert into rules (user_id, match, verdict, source, evidence) values (${USER_ID}, ${match}, ${r.verdict}, ${r.source}, ${r.evidence})
      on conflict (user_id, match_kind, match) do update set verdict = excluded.verdict, source = excluded.source, evidence = excluded.evidence
      where rules.source in ('keep_out', 'always', 'learned') returning (xmax = 0) as fresh`;
    if ((res[0] as { fresh?: boolean } | undefined)?.fresh) added++;
  }
  // Who-matters rules follow the list: un-confirming someone drops their rule.
  const gone = await db`delete from rules where user_id = ${USER_ID} and source in ('keep_out', 'always')
    and not (match = any(${[...want.keys()]}::text[])) returning id`;

  // Learned noise: 4+ messages in 30 days, every one filed as noise, none Kevin asked to see, nothing tracked from them,
  // and not someone he keeps in the inbox or confirmed as a real contact.
  const learned = await db<{ sender: string; name: string | null; n: number }[]>`
    select s.sender, max(s.sender_name) as name, count(*)::int as n
    from seen_messages s
    where s.user_id = ${USER_ID} and s.provider = 'gmail' and s.sender like '%@%' and s.created_at > now() - interval '30 days'
    group by s.sender
    having count(*) >= 4 and bool_and(s.bucket = 'noise') and bool_and(coalesce(s.reviewed, '') <> 'wanted')`;
  const keep = new Set(((await db<{ inbox_keep: string[] | null }[]>`select inbox_keep from profiles where user_id = ${USER_ID}`.catch(() => []))[0]?.inbox_keep ?? []).map((x) => x.toLowerCase()));
  const real = new Set((await listKnowledge().catch(() => [])).filter((k) => k.status === "confirmed").flatMap((k) => [k.key, ...k.aliases].map((x) => x.toLowerCase())));
  for (const l of learned) {
    if (keep.has(l.sender) || real.has(l.sender) || want.has(l.sender)) continue;
    const res = await db`insert into rules (user_id, match, verdict, source, evidence)
      values (${USER_ID}, ${l.sender}, 'noise', 'learned', ${`${l.name ?? l.sender}: the last ${l.n} were all kept out, and you never asked to see one`})
      on conflict (user_id, match_kind, match) do nothing returning id`;
    if (res.length) added++;
  }
  cache = null;
  return { added, removed: gone.length };
}

/**
 * Kevin wants mail from this sender after all. A rule settles mail before any lesson is read, so a noise rule
 * here has to go or the lesson would never get its turn. Comes back with the learned rule it turned off, for undo.
 */
export async function letThrough(sender: string): Promise<string | null> {
  const db = sql();
  const match = sender.trim().toLowerCase();
  await db`delete from rules where user_id = ${USER_ID} and match = ${match} and source = 'keep_out'`.catch(() => null);
  const [r] = await db<{ id: string }[]>`update rules set active = false where user_id = ${USER_ID} and match = ${match} and source = 'learned' and verdict = 'noise' and active returning id`.catch(() => []);
  cache = null;
  return r?.id ?? null;
}

/** Turn a rule off (Kevin's undo on /learn) or back on. An off rule is never re-learned. */
export async function setRule(id: string, active: boolean) {
  await sql()`update rules set active = ${active} where id = ${id} and user_id = ${USER_ID}`;
  cache = null;
}

export async function listRules(): Promise<Rule[]> {
  return sql()<Rule[]>`select id, match, verdict, source, evidence, active, hits, last_hit_at from rules where user_id = ${USER_ID}
    order by active desc, hits desc, created_at desc limit 200`.catch(() => [] as Rule[]);
}
