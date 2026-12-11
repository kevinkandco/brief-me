import { remember } from "./memo";
import { accessToken, gmailAccounts, type Acct } from "./gmail";
import { getIntegration, saveIntegration } from "./realtime";

/**
 * Which calendars Brief Me reads (Paper "Choose your calendars (Dec 11)", Pa19). Each calendar on each
 * connected Google account gets one choice:
 *  - busy: Brief Me plans your day around it (free time, Block it slots, focus ending before a call,
 *    meeting prep, clashes, the welcome-back greeting, the widget);
 *  - show: you see it on the Calendar page, faded, but it never takes your time;
 *  - off:  never read.
 * Choices live in the integrations row 'calendars' (no migration). A calendar with no saved choice gets a
 * guess: main calendars are busy; holidays, birthdays and calendars hidden in Google are off; the rest are shown.
 *
 * Listing calendars needs Google's calendar-list scope. Accounts connected before Dec 11 don't have it, so
 * until they reconnect Brief Me reads only their main calendar, exactly as before.
 */

export type Choice = "busy" | "show" | "off";
export type Cal = {
  /** Google's calendar id ("primary" until the list is readable). */
  id: string; acct: Acct; email: string | null; name: string; color: string | null;
  primary: boolean; canWrite: boolean; kind: "mine" | "shared" | "subscribed";
  choice: Choice; guessed: boolean;
  /** Appeared in the last three days (after the first look), still on its guess. */
  fresh: boolean;
};
type Saved = { choices?: Record<string, Choice>; targets?: string[] | null; seen?: Record<string, number>; since?: number };

type GCal = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; accessRole?: string; selected?: boolean; hidden?: boolean; deleted?: boolean };

export function guess(c: { id: string; primary: boolean; hiddenInGoogle: boolean }): Choice {
  if (c.primary) return "busy";
  if (/#holiday@|#contacts@|#weeknum@|addressbook#/.test(c.id)) return "off";
  if (c.hiddenInGoogle) return "off";
  return "show";
}

async function listFor(a: { acct: Acct; email: string | null; canBlock: boolean }): Promise<{ cals: Omit<Cal, "choice" | "guessed" | "fresh">[]; hidden: Set<string>; listed: boolean }> {
  const main = { id: "primary", acct: a.acct, email: a.email, name: a.email ?? "Your calendar", color: null, primary: true, canWrite: a.canBlock, kind: "mine" as const };
  try {
    const res = await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250", { headers: { Authorization: `Bearer ${await accessToken(a.acct)}` }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return { cals: [main], hidden: new Set(), listed: false };
    const j = (await res.json()) as { items?: GCal[] };
    const hidden = new Set<string>();
    const cals = (j.items ?? []).filter((c) => !c.deleted && c.accessRole !== "freeBusyReader").map((c) => {
      if (c.selected === false || c.hidden) hidden.add(c.id);
      const role = c.accessRole ?? "reader";
      return {
        id: c.primary ? "primary" : c.id, acct: a.acct, email: a.email, name: (c.summaryOverride || c.summary || c.id).trim(), color: c.backgroundColor ?? null,
        primary: !!c.primary, canWrite: a.canBlock && (role === "owner" || role === "writer"),
        kind: c.primary || role === "owner" ? "mine" as const : /@import\.calendar\.google\.com$|#holiday@/.test(c.id) || role === "reader" ? "subscribed" as const : "shared" as const,
      };
    }).sort((x, y) => Number(y.primary) - Number(x.primary));
    if (!cals.some((c) => c.primary)) cals.unshift(main);
    return { cals, hidden, listed: true };
  } catch {
    return { cals: [main], hidden: new Set(), listed: false };
  }
}

/** A calendar's key across accounts: its Google id, or "<acct>|primary" for main calendars. */
export const calKey = (c: { acct: Acct; id: string }) => (c.id === "primary" ? `${c.acct}|primary` : c.id);

// Google's calendar lists barely change: read them once every five minutes. Choices are read fresh each
// time (one small row), so a change in Settings counts everywhere at once, on every server.
async function lists() {
  const accounts = (await gmailAccounts().catch(() => [])).filter((a) => a.canCalendar);
  const per = await Promise.all(accounts.map(async (a) => ({ a, ...(await listFor(a)) })));
  return { accounts, per };
}
let listOnce = remember(5 * 60_000, lists);
export function forgetCalendarList() { listOnce = remember(5 * 60_000, lists); }

export async function calendars(): Promise<{ cals: Cal[]; needsList: { acct: Acct; email: string | null }[]; targets: string[] }> {
  const [{ accounts, per }, saved] = await Promise.all([listOnce(), getIntegration<Saved>("calendars").catch(() => null).then((x) => x ?? {})]);
  const cals: Cal[] = [];
  const seenKeys = new Set<string>();
  // One calendar shared into two accounts is one row, under the account that can edit it (else the first).
  const all = per.flatMap((p) => p.cals.map((c) => ({ c, hidden: p.hidden.has(c.id) })))
    .sort((x, y) => Number(y.c.canWrite) - Number(x.c.canWrite));
  const fresh: Record<string, number> = {};
  for (const { c, hidden } of all) {
    const k = calKey(c);
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    const pick = saved.choices?.[k];
    const firstSeen = saved.seen?.[k];
    // New = showed up after the first time Brief Me looked at this list, in the last three days, still on its guess.
    const isNew = !c.primary && !pick && !!saved.since && (!firstSeen || (firstSeen - saved.since > 60_000 && Date.now() - firstSeen < 3 * 86_400_000));
    cals.push({ ...c, choice: pick ?? guess({ id: c.id, primary: c.primary, hiddenInGoogle: hidden }), guessed: !pick, fresh: isNew });
    if (!saved.seen?.[k]) fresh[k] = Date.now();
  }
  // Keep account order (first connected first), main calendar first, then by name.
  const order = new Map(accounts.map((a, i) => [a.acct, i]));
  cals.sort((x, y) => (order.get(x.acct)! - order.get(y.acct)!) || Number(y.primary) - Number(x.primary) || x.name.localeCompare(y.name));
  // Only once every account can list its calendars: before that, "first look" would be just the main calendars.
  const listedAll = per.every((p) => p.listed);
  if (listedAll && Object.keys(fresh).length) await saveIntegration("calendars", { seen: { ...(saved.seen ?? {}), ...fresh }, ...(saved.since ? {} : { since: Date.now() }) }).catch(() => {});
  // Block it: where it was saved, else every account's main calendar it can write to (the old behaviour).
  const writable = cals.filter((c) => c.canWrite && c.choice !== "off").map(calKey);
  const targets = saved.targets ? saved.targets.filter((k) => writable.includes(k)) : cals.filter((c) => c.primary && c.canWrite && c.choice !== "off").map(calKey);
  return { cals, needsList: per.filter((p) => !p.listed).map((p) => ({ acct: p.a.acct, email: p.a.email })), targets };
}

/** The calendars to read for one account: busy and shown ones, with which is which. */
export async function readSet(acct: Acct): Promise<{ id: string; busy: boolean }[]> {
  const { cals } = await calendars().catch(() => ({ cals: [] as Cal[] }));
  const mine = cals.filter((c) => c.acct === acct);
  if (!mine.length) return [{ id: "primary", busy: true }];
  return mine.filter((c) => c.choice !== "off").map((c) => ({ id: c.id, busy: c.choice === "busy" }));
}

/** Where Block it puts its busy event: [{acct, cal}]. */
export async function blockTargets(): Promise<{ acct: Acct; cal: string }[] | null> {
  const { cals, targets } = await calendars().catch(() => ({ cals: [] as Cal[], targets: [] as string[] }));
  if (!cals.length) return null;
  return cals.filter((c) => targets.includes(calKey(c))).map((c) => ({ acct: c.acct, cal: c.id }));
}

export async function saveChoice(key: string, choice: Choice) {
  const saved = (await getIntegration<Saved>("calendars").catch(() => null)) ?? {};
  const patch: Saved = { choices: { ...(saved.choices ?? {}), [key]: choice } };
  // Turning a calendar off takes it out of Block it's targets; blocks already on it stay where they are.
  if (choice === "off" && saved.targets) patch.targets = saved.targets.filter((k) => k !== key);
  await saveIntegration("calendars", patch as Record<string, unknown>);
}

export async function saveTargets(keys: string[]) {
  await saveIntegration("calendars", { targets: keys });
}
