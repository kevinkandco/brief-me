import { Nav } from "../nav";
import type { LRowProps } from "../lrow";
import type { WaitLine } from "../comesback";
import { NeedsList } from "../needslist";
import type { RowItem } from "../rows";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { getWaiting } from "@/lib/triage";
import type { HandoffCtx } from "@/lib/delegate";
import { backSentence } from "@/lib/backto";
import { AGENT_LABEL, runningDispatches } from "@/lib/firewall";
import { readableTitle } from "@/lib/readable";
import { aboutWhat, dayLabel, quietWords, stuckLine } from "@/lib/comesback";
import { loadRow, loadToday, toRow } from "@/lib/today";
import { NeedsTabs } from "../goals/tabs";
import { dayWord, firstName, shortAgo, SOURCE_NAME } from "@/lib/listfmt";

export const dynamic = "force-dynamic";

const TZ = "America/Los_Angeles";
const dayTime = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" });

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const NUM = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const num = (n: number) => NUM[n] ?? String(n);

/**
 * Waiting on others (Paper Pa24 A): everything other people owe you, by when it comes back. What's back today is
 * on top, the rest is in date order with the reason for its date, so there's nothing here to keep an eye on.
 * Agents say when they're done, so they have no date and sit at the end.
 */
export default async function WaitingPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const { open } = await searchParams;
  const [t, loops, running] = await Promise.all([loadToday(), getWaiting(60), runningDispatches()]);
  const { profile, score, items, agentMoving, shipped } = t;
  const now = Date.now();

  const lines: { id: string; at: number; w: WaitLine }[] = [];
  const agents: LRowProps[] = [];
  const delegates: string[] = [];
  const panelItems: RowItem[] = [];
  for (const l of loops) {
    if (shipped.has(l.id)) continue; // its pull request is merged or closed
    const it = toRow(l);
    panelItems.push(it);
    if (it.wait) {
      const w = it.wait;
      lines.push({ id: l.id, at: Date.parse(w.at), w: {
        who: cap(w.who), what: w.what, day: w.day, back: w.back,
        read: w.back ? (w.stuck ? "Decide" : it.draft_text ? "Read it" : undefined) : undefined,
        line: w.stuck ? stuckLine(w) : w.back ? `${quietWords(w.quietDays)}.${it.draft_text ? " I wrote a short follow-up for you to send." : ""}` : [w.why, w.sentLine].filter(Boolean).join(" "),
      } });
      continue;
    }
    const c = ((l as unknown as { context?: Record<string, unknown> }).context ?? {}) as Record<string, unknown>;
    const ho = (c.handoff && typeof c.handoff === "object" ? c.handoff : null) as HandoffCtx | null;
    if (ho) {
      // Handed to a person: it keeps its own date (lib/delegate.ts) and opens the hand-off panel.
      delegates.push(l.id);
      const who = firstName(ho.to) ?? "them";
      const back = ho.state === "looks_done" || ho.state === "asked" || ho.state === "quiet" || (!!ho.quiet_at && Date.parse(ho.quiet_at) <= now);
      const left = (ho.nudge_auto ?? 0) - (ho.nudges_sent ?? 0);
      const nudged = ho.nudges_sent && ho.last_nudge ? `${ho.last_nudge.by === "you" ? "You" : "I"} ${ho.channel === "missive" ? `nudged ${who} in Missive` : `emailed ${who} a nudge`} ${dayTime(ho.last_nudge.at)}${ho.last_nudge.by === "you" ? "" : ", as you"}.` : `You handed this to ${who} ${dayWord(ho.sent_at ?? l.first_seen_at)}.`;
      const next = back ? "" : left > 0 ? ` If it's still quiet then, I nudge ${who} as you.` : "";
      const said = ho.signal ? `${ho.state === "looks_done" ? "Looks done" : ho.state === "asked" ? `${who} asked you` : "It moved"}: ${ho.signal.replace(/[.\s]+$/, "")}.` : "";
      lines.push({ id: l.id, at: back ? 0 : ho.quiet_at ? Date.parse(ho.quiet_at) : Infinity, w: {
        who, what: aboutWhat(l), handoff: true, back, day: back ? "Today" : ho.quiet_at ? dayLabel(ho.quiet_at) : "No date",
        line: (ho.state !== "sent" && ho.state !== "quiet" && said) || `${nudged}${next}`, read: back ? "Open" : undefined,
      } });
      continue;
    }
    const src = SOURCE_NAME[l.source ?? ""] ?? null;
    agents.push({
      id: l.id, source: l.source, name: firstName(l.counterparty) ?? src, subject: readableTitle(l.title), note: `you started it ${dayWord(l.first_seen_at)}`,
      href: null, green: typeof c.change === "string" ? c.change : null,
      acts: [l.source_url ? { kind: "link", href: l.source_url, label: src ? `Open in ${src}` : "Open", icon: "open", external: true } : undefined,
        { kind: "triage", action: "done", label: "Close it", icon: "check", doneLabel: "Closed" }],
      pill: { text: "Waiting", tone: "grey" }, time: shortAgo(l.last_seen_at),
    });
  }
  lines.sort((a, b) => a.at - b.at);
  const back = lines.filter((x) => x.w.back), coming = lines.filter((x) => !x.w.back);

  // Agents working for you: what they're doing, and where to watch.
  // The item itself is only here while Claude has it, so its row opens the same panel as in Needs you.
  const handed = new Map((await Promise.all(running.filter((d) => d.plan?.back && d.loop_id).map((d) => loadRow(d.loop_id!).catch(() => null)))).filter((r) => r !== null).map((r) => [r.id, r]));
  panelItems.push(...handed.values());
  for (const d of running) {
    const item = d.loop_id ? handed.get(d.loop_id) : undefined;
    const title = (d as unknown as { plan?: { title?: string } | null }).plan?.title ?? d.task.split("\n")[0].replace(/^Do this for Kevin: /, "");
    const startedAt = d.started_at ?? d.created_at;
    const row: LRowProps = {
      id: item?.id ?? d.id, source: "claude", name: AGENT_LABEL[d.agent] ?? "Agent", subject: title,
      note: d.plan?.back ? backSentence(d.plan.back) : `${d.started_by === "auto" ? "I started it" : "you started it"} ${dayWord(startedAt)}`,
      href: item ? null : d.session_url, green: (d as unknown as { progress?: string | null }).progress ?? null,
      acts: [d.session_url ? { kind: "link", href: d.session_url, label: "Watch it work", icon: "open", external: true } : undefined, undefined],
      pill: { text: d.status === "queued" ? "Starting" : "Moving", tone: "teal" }, time: shortAgo(startedAt),
    };
    agents.push(row);
  }
  for (const m of agentMoving) {
    if (loops.some((l) => l.id === m.id)) continue;
    agents.push({
      id: m.id, source: m.source, name: (m.counterparty ?? "Claude").replace(/^(Claude|Codex): /, ""), subject: readableTitle(m.title),
      note: `you started it ${dayWord(m.first ?? new Date())}`, href: null, green: m.change ?? null,
      acts: [m.source_url ? { kind: "link", href: m.source_url, label: "Open the session", icon: "open", external: true } : undefined,
        { kind: "triage", action: "done", label: "Close it", icon: "check", doneLabel: "Closed" }],
      pill: { text: "Moving", tone: "teal" }, time: shortAgo(m.last ?? m.first),
    });
  }

  // Kevin, Dec 16: tapping a waiting row took him to triage. Every row that is an item now opens the same
  // right panel as Needs you (who it's with, what you sent, Open in Gmail, Done / Later). Agent runs without
  // an item (running hand-offs) still go to the session.
  panelItems.push(...agentMoving.filter((m) => !loops.some((l) => l.id === m.id)).map((m) => ({ ...m, kind: "they_owe" })));
  const at = new Map(lines.map((x, i) => [x.id, i]));
  panelItems.sort((a, b) => (at.get(a.id) ?? 999) - (at.get(b.id) ?? 999)); // ‹ › step through the list as shown
  const known = new Set(panelItems.map((i) => i.id));
  const extra = open && !known.has(open) ? await loadRow(open).catch(() => null) : null;
  if (extra) panelItems.unshift(extra);
  const canSend = panelItems.length ? !!(await gmailConnected().catch(() => null)) : false;
  const names = [...new Set(back.map((x) => x.w.who))];
  const lead = back.length ? `${names.length === 1 ? names[0] : names.length === 2 ? names.join(" and ") : `${cap(num(back.length))} things`} ${names.length === 1 ? "is" : "are"} back today.` : "";
  const rest = coming.length ? (coming.length === 1 ? `${back.length ? "The other one" : "This one"} has a date, so you can forget about it until then.` : `${back.length ? `The other ${num(coming.length)}` : `These ${num(coming.length)}`} have a date, so you can forget about them until then.`) : "";
  const wl = (xs: typeof lines) => xs.map((x) => ({ id: x.id, w: x.w }));
  return (
    <main className="shell listpage">
      <Nav on="waiting" profile={profile} score={score} counts={{ needs: items.length, waiting: t.waitingRows.length }} />
      <header className="lp-head">
        <div>
          <h1>Waiting on others</h1>
          <p className="sub">{[lead, rest].filter(Boolean).join(" ") || (agents.length ? "Nobody owes you anything. Your agents are still working." : "Nobody owes you anything right now.")}</p>
        </div>
        <NeedsTabs on="waiting" />
      </header>
      <NeedsList items={panelItems} initial={open && (known.has(open) || extra) ? open : null} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} delegates={delegates}
        groups={[{ label: "Back today", now: true, rows: [], waits: wl(back) }, { label: "Coming back", rows: [], waits: wl(coming), held: t.held.map((h) => ({ dispatchId: h.id, loopId: h.loop_id, title: h.title, line: h.line })) }, { label: "Agents working for you", rows: agents }].filter((g) => g.rows.length || g.waits?.length || g.held?.length)} />
      {lines.length ? <p className="lp-foot">If someone answers sooner, it comes back then.</p> : null}
    </main>
  );
}
