import { sql, USER_ID } from "./db";
import { calendarWhileAway } from "./calendar";
import { bare, fullMessage, gmail, gmailAccounts, short } from "./gmail";
import { getAbout, listKnowledge, matcher, type Known } from "./knowledge";
import { missiveThread } from "./missive";
import { accountOf, htmlToText, loadThread, tidy } from "./original";
import { loadSlackThread, slackApi, slackMe } from "./slackread";

/**
 * What a reply is written from (Paper "Draft from a note", Pb1W): the whole conversation, past messages with
 * this person, who they are to Kevin, and his calendar when dates come up. Each part is read live and any
 * part that can't be read is simply left out, so the "Used" line only ever names what was really there.
 */

const TZ = "America/Los_Angeles";
const when = (d: string | number | Date | null) => (d ? new Date(d).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[cut here, the rest is longer]` : s);

type Line = { who: string; mine: boolean; at: string; text: string; team?: boolean };
export type DraftContext = {
  channel: "email" | "slack" | "missive" | "other";
  dm: boolean;
  person: { name: string; email: string | null } | null;
  thread: Line[]; earlier: number;
  past: Line[];
  /** Kevin's own emails to other people: how he sounds, never what they say. */
  style: string[];
  known: Known | null;
  about: string | null;
  calendar: string | null;
};

type Row = { dedupe_key: string | null; source: string | null; source_url: string | null; counterparty: string | null; title: string; summary: string | null; context: Record<string, unknown> | null };

/** Words that mean a date is in play, so the calendar is worth reading. */
const DATES = /\b(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?s?\b|\b(today|tonight|tomorrow|week|weekend|month|calendar|schedule|reschedule|meet(ing)?|call|free|available|availability|lunch|dinner|coffee|time that works|slot)\b|\b\d{1,2}(:\d{2})?\s?(am|pm)\b/i;

/** Newest first until the budget runs out, then back in order. Says how many older ones didn't fit. */
function fit(lines: Line[], budget: number) {
  const out: Line[] = [];
  let left = budget;
  for (const l of [...lines].reverse()) {
    if (left <= 0) break;
    const text = clip(l.text, 6000);
    left -= text.length;
    out.unshift({ ...l, text });
  }
  return { lines: out, dropped: lines.length - out.length };
}

/** The last emails to and from this person outside this thread, and a few Kevin sent to anyone. */
async function pastEmails(email: string | null, skipThread: string | null): Promise<{ past: Line[]; style: string[] }> {
  const accounts = await gmailAccounts().catch(() => []);
  const read = async (q: string, max: number) => {
    const per = await Promise.all(accounts.map(async (a) => {
      try {
        const r = await gmail<{ messages?: { id: string; threadId: string }[] }>(a.acct, `messages?${new URLSearchParams({ q, maxResults: String(max + 4) })}`);
        const ids = (r.messages ?? []).filter((m) => m.threadId !== skipThread).slice(0, max);
        return (await Promise.all(ids.map((m) => fullMessage(a.acct, m.id).catch(() => null)))).filter((m) => !!m);
      } catch { return []; }
    }));
    return per.flat().sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")).slice(0, max)
      .map((m) => ({ m, text: tidy(m.text || htmlToText(m.html ?? "")) })).filter((x) => x.text);
  };
  const [both, sent] = await Promise.all([
    email ? read(`{from:${email} to:${email}} -in:drafts -in:spam -in:trash`, 8) : Promise.resolve([]),
    read(`in:sent${email ? ` -to:${email}` : ""} -in:drafts`, 4),
  ]);
  return {
    past: both.reverse().map(({ m, text }) => ({ who: m.mine ? "Kevin" : short(m.from), mine: m.mine, at: when(m.date), text: `Subject: ${m.subject}\n${clip(text, 1800)}` })),
    style: sent.map((x) => clip(x.text, 700)),
  };
}

/** The next nine days as Kevin's busy times. Titles only for things this person is on. */
async function calendarText(person: DraftContext["person"]): Promise<string | null> {
  const now = new Date();
  const r = await calendarWhileAway(now, new Date(now.getTime() + 8 * 864e5)).catch(() => null);
  if (r?.source !== "google") return null;
  const t = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).replace(":00", "");
  return Array.from({ length: 8 }, (_, i) => {
    const d = new Date(now.getTime() + i * 864e5);
    const ymd = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: TZ });
    const busy = r.events.filter((e) => e.kind !== "place" && ymd(e.start) === ymd(d)).map((e) => {
      const theirs = !!person?.email && e.detail?.people.some((p) => p.email?.toLowerCase() === person.email);
      return `${e.allDay ? "all day" : `${t(e.start)}${e.end ? ` to ${t(e.end)}` : ""}`}${theirs ? ` (${e.title}, with ${person!.name})` : ""}`;
    });
    return `${d.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" })}: ${busy.length ? `busy ${busy.join(", ")}` : "nothing on it"}`;
  }).join("\n");
}

export async function draftContext(loopId: string, note: string | null, to: string[] = []): Promise<DraftContext | null> {
  const [row] = await sql()<Row[]>`
    select dedupe_key, source, source_url, counterparty, title, summary, context from loops where id = ${loopId} and user_id = ${USER_ID}`;
  if (!row) return null;
  const key = row.dedupe_key ?? "";
  const out: DraftContext = { channel: "other", dm: false, person: null, thread: [], earlier: 0, past: [], style: [], known: null, about: null, calendar: null };
  let gmailThread: string | null = null;

  if (key.startsWith("gmail:")) {
    out.channel = "email";
    gmailThread = key.slice(6);
    const o = await loadThread(gmailThread, accountOf(row.context, row.source_url), "last").catch((e) => { console.error("draft thread", (e as Error).message); return null; });
    if (o) {
      const all = [...(o.thread ?? []), { from: o.from, fromAddr: o.fromAddr, mine: !!o.mine, date: o.date, text: o.text }];
      out.thread = all.map((m) => ({ who: m.mine ? "Kevin" : m.from, mine: m.mine, at: when(m.date), text: m.text }));
      const them = [...all].reverse().find((m) => !m.mine);
      if (them) out.person = { name: them.from, email: them.fromAddr?.toLowerCase() ?? null };
    }
  } else if (key.startsWith("missive:")) {
    out.channel = "missive";
    const t = await missiveThread(key.slice(8)).catch(() => null);
    if (t?.ok) {
      out.thread = t.entries.map((e) => ({ who: e.mine ? "Kevin" : e.from, mine: e.mine, at: when(e.at * 1000), text: e.text, team: e.kind === "comment" }));
      out.earlier = t.more;
      const f = t.reply?.to[0];
      if (f) out.person = { name: f.name || f.address || "", email: f.address?.toLowerCase() ?? null };
    }
  } else if (key.startsWith("slack:")) {
    out.channel = "slack";
    const t = await loadSlackThread(loopId).catch(() => null);
    if (t?.ok) {
      out.dm = t.dm;
      out.earlier = t.more;
      out.thread = t.msgs.map((m) => ({ who: m.mine ? "Kevin" : m.name, mine: m.mine, at: when(Number(m.ts) * 1000), text: htmlToText(m.html) })).filter((m) => m.text.trim());
      const them = [...t.msgs].reverse().find((m) => !m.mine);
      if (them) out.person = { name: them.name, email: null };
      // Further back in the same DM. A channel thread stays just the thread.
      if (t.dm && t.msgs[0]) out.past = await olderDm(t.channel, t.msgs[0].ts, them?.name ?? "Them").catch(() => []);
    }
  }
  // He changed who it goes to: write to the people on screen.
  if (to.length && !to.some((a) => bare(a) === out.person?.email)) out.person = { name: short(to[0]), email: bare(to[0]) };
  if (!out.person && row.counterparty) out.person = { name: row.counterparty.replace(/\s*\((DM|mention)\)$/, "").replace(/\s*<[^>]+>/, ""), email: null };

  const f = fit(out.thread, 40_000);
  out.thread = f.lines; out.earlier += f.dropped;

  const mail = out.channel === "email" || out.channel === "missive";
  const last = out.thread.filter((m) => !m.mine).slice(-2).map((m) => m.text).join("\n");
  const [emails, rows, about, calendar] = await Promise.all([
    mail ? pastEmails(out.person?.email && /^[^\s@(){}"]+@[^\s@(){}"]+$/.test(out.person.email) ? out.person.email : null, gmailThread) : null,
    listKnowledge().catch(() => [] as Known[]),
    getAbout().catch(() => null),
    DATES.test(`${note ?? ""}\n${last}`) ? calendarText(out.person) : null,
  ]);
  if (emails) { out.past = emails.past; out.style = emails.style; }
  const k = out.person ? matcher(rows.filter((r) => r.kind === "person"))(out.person.name, out.person.email) : undefined;
  out.known = k ?? null;
  out.about = about?.text?.slice(0, 3000) ?? null;
  out.calendar = calendar;
  return out;
}

type Hist = { ok: boolean; error?: string; messages?: { ts: string; user?: string; text?: string; subtype?: string }[]; [k: string]: unknown };
async function olderDm(channel: string, before: string, them: string): Promise<Line[]> {
  const r = await slackApi<Hist>("conversations.history", { channel, latest: before, limit: 20 });
  if (!r.ok) return [];
  const me = await slackMe();
  return (r.messages ?? []).filter((m) => m.text?.trim() && !m.subtype).reverse()
    .map((m) => ({ who: m.user === me ? "Kevin" : them, mine: m.user === me, at: when(Number(m.ts) * 1000), text: clip(m.text!, 800) }));
}
