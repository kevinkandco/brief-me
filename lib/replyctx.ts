import { gmail, gmailAccounts } from "./gmail";
import { htmlToText, loadOriginal, tidy } from "./original";
import { listKnowledge, matcher, getAbout, type Known } from "./knowledge";
import { calendarWhileAway } from "./calendar";
import { loadSlackThread } from "./slackread";

/**
 * Everything Brief Me knows that a reply can draw on (Paper Pb1W): the conversation itself, how Kevin
 * has written to this person before, who they are to him, and his calendar when a time comes up.
 * Each part is optional and read live; a part that fails or is slow is left out, never guessed.
 */

const TZ = "America/Los_Angeles";
const norm = (s: string) => s.trim().toLowerCase();
const bare = (a: string) => (a.match(/<([^>]+)>/)?.[1] ?? a).trim();
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
/** Words that mean a time or a meeting is being talked about, so the calendar is worth reading. */
const WHEN = /\b(mon|tue|wed|thu|fri|sat|sun)(day|s|n|r|rs)?\b|\b(today|tonight|tomorrow|next week|this week|weekend|morning|afternoon|evening|noon|lunch|coffee|dinner|breakfast|call|meet|meeting|chat|catch up|schedule|reschedul\w*|free|available|availability|calendar|slot|time)\b|\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}\b/i;

export type Used = { key: "thread" | "past" | "who" | "calendar" | "voice"; label: string };
export type ReplyCtx = { text: string; used: Used[]; person: { name: string | null; email: string | null } };

const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const within = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** Cut the quoted history off a sent email so only what Kevin wrote is left. */
function ownWords(text: string) {
  const cut = text.search(/\n\s*(On .{4,120}wrote:|-{2,} ?(Original|Forwarded) Message|From: .+\n(Sent|Date): )|\n>/i);
  return tidy(cut > 0 ? text.slice(0, cut) : text);
}

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };
const b64 = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
function bodyText(p: Part | undefined): string {
  if (!p) return "";
  const plain: string[] = [], html: string[] = [];
  const walk = (x: Part) => {
    if (x.mimeType === "text/plain" && x.body?.data) plain.push(b64(x.body.data));
    else if (x.mimeType === "text/html" && x.body?.data) html.push(b64(x.body.data));
    for (const c of x.parts ?? []) walk(c);
  };
  walk(p);
  return plain.join("\n") || htmlToText(html.join("\n"));
}

/** Kevin's last few emails to this person, newest first, his own words only. */
export async function pastEmailsTo(email: string, skipThread: string | null, max = 6): Promise<{ date: string; subject: string; text: string }[]> {
  const accounts = await gmailAccounts().catch(() => []);
  const found: { t: number; date: string; subject: string; text: string }[] = [];
  await Promise.all(accounts.map(async (a) => {
    try {
      const list = await gmail<{ messages?: { id: string; threadId: string }[] }>(a.acct, `messages?${new URLSearchParams({ q: `in:sent to:${email}`, maxResults: String(max + 2) })}`);
      const ids = (list.messages ?? []).filter((m) => m.threadId !== skipThread).slice(0, max);
      const msgs = await Promise.all(ids.map((m) => gmail<{ internalDate?: string; payload?: Part & { headers?: { name: string; value: string }[] } }>(a.acct, `messages/${m.id}?format=full`).catch(() => null)));
      for (const m of msgs) {
        if (!m) continue;
        const text = ownWords(bodyText(m.payload));
        if (!text) continue;
        const t = Number(m.internalDate ?? 0);
        const subject = m.payload?.headers?.find((h) => h.name.toLowerCase() === "subject")?.value ?? "";
        found.push({ t, date: new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TZ }), subject, text: cap(text, 700) });
      }
    } catch { /* that account is left out */ }
  }));
  return found.sort((x, y) => y.t - x.t).slice(0, max).map(({ t: _t, ...r }) => r);
}

/** The next two weeks, as Kevin's calendar has it (busy times only). */
async function calendarText(): Promise<string | null> {
  const now = new Date();
  const r = await calendarWhileAway(now, new Date(now.getTime() + 14 * 864e5));
  if (r.source === "none") return null;
  const day = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
  const hm = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
  const lines = r.events.filter((e) => !e.shown).slice(0, 60).map((e) =>
    e.allDay ? `${day(e.start)} all day: ${e.title}` : `${day(e.start)} ${hm(e.start)}${e.end ? `-${hm(e.end)}` : ""}: ${e.title}`);
  return `Today is ${now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: TZ })}, ${hm(now)} Pacific. Kevin's working hours are roughly 9 AM to 6 PM Pacific.\nBusy in the next two weeks (anything not listed is free):\n${lines.join("\n") || "(nothing booked)"}`;
}

export async function replyContext(item: { id: string; dedupe_key?: string | null; source?: string | null; counterparty?: string | null }, note: string): Promise<ReplyCtx> {
  const key = item.dedupe_key ?? "";
  const used: Used[] = [];
  const parts: string[] = [];
  let personName: string | null = null, personEmail: string | null = null;
  let convo = "";

  // 1. The conversation itself.
  if (key.startsWith("gmail:") || key.startsWith("missive:")) {
    const o = await within(loadOriginal(item.id), 6000);
    if (o) {
      personName = o.from ?? null;
      personEmail = o.fromAddr ?? (EMAIL.test(bare(o.from ?? "")) ? bare(o.from) : null);
      const earlier = (o.thread ?? []).slice(-6).map((m) => `${m.mine ? "Kevin" : m.from} (${m.date ? new Date(m.date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ }) : ""}):\n${cap(tidy(m.text || m.snippet), 1500)}`);
      convo = [
        ...earlier,
        `${o.mine ? "Kevin" : o.from} (latest${o.date ? `, ${new Date(o.date).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ })}` : ""}):\nTo: ${o.to ?? ""}${o.cc ? `\nCc: ${o.cc}` : ""}\nSubject: ${o.subject ?? ""}\n${cap(o.text, 5000)}`,
      ].join("\n\n---\n\n");
      used.push({ key: "thread", label: (o.thread?.length ?? 0) > 0 ? `this thread (${(o.thread?.length ?? 0) + 1})` : "this email" });
    }
  } else if (key.startsWith("slack:")) {
    const t = await within(loadSlackThread(item.id), 6000);
    if (t?.ok) {
      const strip = (h: string) => tidy(htmlToText(h));
      convo = t.msgs.slice(-20).map((m) => `${m.mine ? "Kevin" : m.name}: ${cap(strip(m.html), 800)}`).join("\n");
      personName = t.people[0]?.name ?? null;
      used.push({ key: "thread", label: t.dm ? "this conversation" : "this Slack thread" });
    }
  }
  if (convo) parts.push(`THE CONVERSATION (oldest first)\n${convo}`);
  if (!personName && item.counterparty) personName = item.counterparty.replace(/\s*\((DM|mention)\)$/, "");
  const first = personName?.replace(/["<].*$/, "").trim().split(/\s+/)[0] || null;

  // 2-4 in parallel: past emails, who they are, the calendar.
  const wantsCal = WHEN.test(note) || WHEN.test(convo.slice(-3000));
  const threadId = key.startsWith("gmail:") ? key.slice(6) : null;
  const [past, rows, about, cal] = await Promise.all([
    personEmail ? within(pastEmailsTo(personEmail, threadId), 6000) : Promise.resolve(null),
    within(listKnowledge(), 3000),
    within(getAbout(), 3000),
    wantsCal ? within(calendarText(), 5000) : Promise.resolve(null),
  ]);
  if (past?.length) {
    parts.push(`HOW KEVIN HAS WRITTEN TO ${(first ?? "THEM").toUpperCase()} BEFORE (his own words, newest first; match this tone, length, greeting and sign-off)\n${past.map((p) => `[${p.date}] ${p.subject}\n${p.text}`).join("\n\n")}`);
    used.push({ key: "past", label: `${past.length} past ${past.length === 1 ? "email" : "emails"} with ${first ?? "them"}` });
  }
  const k: Known | undefined = rows ? matcher(rows as Known[])(personName, personEmail) : undefined;
  if (k) {
    parts.push(`WHO THEY ARE TO KEVIN (from Who matters)\n${k.name}${k.note ? `: ${k.note}` : ""}${k.priority === "always" ? " (always matters)" : ""}`);
    used.push({ key: "who", label: `${first ?? k.name} in Who matters` });
  }
  if (about?.text) parts.push(`ABOUT KEVIN\n${cap(about.text, 1200)}`);
  if (cal) {
    parts.push(`KEVIN'S CALENDAR\n${cal}`);
    used.push({ key: "calendar", label: "your calendar" });
  }
  return { text: parts.join("\n\n"), used, person: { name: personName, email: personEmail } };
}
