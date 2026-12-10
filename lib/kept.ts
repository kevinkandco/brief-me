import { sql, USER_ID } from "./db";

/**
 * What Brief Me kept out of the brief, counted one way everywhere. The check-in logs each batch as one
 * 'handled' event in its own words ("Kept 8 out since 6:38 AM: 5 newsletters, ...", "Kept 2 Seattle Parks
 * receipts and 1 LinkedIn job alert out"). The screen used to count those lines (10) while the audio added
 * up the emails in them (23), so they disagreed. Both now count emails, over the same 36 hours.
 */
export const KEPT_WINDOW_H = 36;

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

/** How many emails one "Kept ... out" line covers. 0 when the line isn't a kept-out line. */
export function keptIn(summary: string): number {
  const m = summary.match(/^Kept\s+(.*?)\s+out\b/i);
  if (!m) return 0;
  let n = 0;
  for (const tok of m[1].split(/[\s,()]+/)) {
    const t = tok.toLowerCase();
    if (/^\d+$/.test(t)) n += Number(t);
    else if (WORDS[t] && n === 0) n += WORDS[t]; // "Kept a newsletter out", "Kept one ... out"
  }
  return n || 1;
}

/** Lines Brief Me logged as handled that are about something Kevin did (sent, posted, allowed). */
export const isKevinsOwn = (summary: string) => /^(Sent your|Posted your|You )/.test(summary);

export type KeptRow = { summary: string; created_at: Date; n: number };

export async function keptOut(hours = KEPT_WINDOW_H): Promise<{ rows: KeptRow[]; emails: number }> {
  const rows = await sql()<{ summary: string; created_at: Date }[]>`
    select summary, created_at from events where user_id = ${USER_ID} and type = 'handled'
    and summary ~* '^Kept ' and created_at > now() - make_interval(hours => ${hours}) order by created_at desc limit 60`;
  const out = rows.map((r) => ({ ...r, n: keptIn(r.summary) }));
  return { rows: out, emails: out.reduce((a, r) => a + r.n, 0) };
}
