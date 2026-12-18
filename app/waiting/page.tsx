import { Nav } from "../nav";
import { type LRowProps, type Tone } from "../lrow";
import { NeedsList } from "../needslist";
import type { RowItem } from "../rows";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { getWaiting } from "@/lib/triage";
import type { HandoffCtx } from "@/lib/delegate";
import { AGENT_LABEL, runningDispatches } from "@/lib/firewall";
import { readableTitle } from "@/lib/readable";
import { loadRow, loadToday, plural, toRow } from "@/lib/today";
import { dayWord, firstName, shortAgo, SOURCE_NAME } from "@/lib/listfmt";

export const dynamic = "force-dynamic";

const DONE_WORDS = /\b(done|sent|signed|merged|shipped|approved|finished|replied|delivered|paid|booked|confirmed)\b/i;
const ASK_WORDS = /\b(asked|question|needs your|waiting on you|wants you)\b|\?/i;
const TZ = "America/Los_Angeles";
const dayTime = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" });

/**
 * Waiting on others (Paper F, Dec 10): what other people and agents owe you. What moved since your brief
 * comes first, then what's still quiet. Every row says how it got here (you handed it off, you asked, you
 * started it), and the same two buttons as everywhere: Close or Nudge, then Open or Later.
 */
export default async function WaitingPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  const { open } = await searchParams;
  const [t, loops, running] = await Promise.all([loadToday(), getWaiting(60), runningDispatches()]);
  const { profile, score, items, brief, agentMoving } = t;
  const briefAt = brief ? new Date(brief.created_at).getTime() : Date.now() - 12 * 3600_000;
  const now = Date.now();
  const giveIt = new Date(now + 2 * 86_400_000);
  giveIt.setUTCHours(17, 0, 0, 0); // about 9 AM Pacific
  const giveLabel = giveIt.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });

  const moved: LRowProps[] = [];
  const delegates: string[] = [];
  const still: LRowProps[] = [];

  for (const l of loops) {
    const c = ((l as unknown as { context?: Record<string, unknown> }).context ?? {}) as Record<string, unknown>;
    const change = typeof c.change === "string" ? c.change : null;
    const last = new Date(l.last_seen_at).getTime(), first = new Date(l.first_seen_at).getTime();
    const hoState = ((c.handoff && typeof c.handoff === "object" ? (c.handoff as { state?: string }).state : null) ?? null);
    const hasMoved = hoState ? ["moving", "looks_done", "asked"].includes(hoState) : last > briefAt && last - first > 5 * 60_000;
    const quietDays = Math.floor((now - last) / 86_400_000);
    // Hand-offs (delegation thread, PR 72) carry context.handoff with a state: sent / moving / looks_done / asked / quiet.
    const ho = (c.handoff && typeof c.handoff === "object" ? c.handoff : null) as HandoffCtx | null;
    if (ho) delegates.push(l.id);
    // A nudge isn't them moving. Say what went out, by whom, when and how, and keep it with the rest that's waiting.
    const nudged = ho && ho.state === "sent" && ho.nudges_sent ? ho : null;
    const nudgeLine = nudged?.last_nudge
      ? `No reply yet. ${nudged.last_nudge.by === "you" ? "You" : "I"} ${nudged.channel === "missive" ? `nudged ${firstName(nudged.to) ?? "them"} in Missive` : `emailed ${firstName(nudged.to) ?? "them"} a nudge`} ${dayTime(nudged.last_nudge.at)}${nudged.last_nudge.by === "you" ? "" : ", as you"}.`
      : null;
    const how = ho ? `you handed this off${ho.to ? ` to ${firstName(ho.to)}` : ""} ${dayWord(ho.sent_at ?? l.first_seen_at)}` : `you asked ${dayWord(l.first_seen_at)}`;
    const person = !!l.counterparty && !/^(Claude|Codex):/.test(l.counterparty);
    const src = SOURCE_NAME[l.source ?? ""] ?? null;
    const pill: { text: string; tone: Tone } = nudged ? { text: (nudged.nudge_auto ?? 0) > (nudged.nudges_sent ?? 0) ? `Nudged ${nudged.nudges_sent} of ${nudged.nudge_auto}` : `Nudged ${nudged.nudges_sent === 1 ? "once" : "twice"}`, tone: "orange" }
      : hoState === "looks_done" ? { text: "Looks done", tone: "teal" }
      : hoState === "asked" ? { text: "Asked you", tone: "orange" }
      : hoState === "moving" ? { text: "Moving", tone: "teal" }
      : hasMoved
      ? change && DONE_WORDS.test(change) ? { text: "Looks done", tone: "teal" }
        : (change && ASK_WORDS.test(change)) || c.needs ? { text: "Asked you", tone: "orange" } : { text: "Moving", tone: "teal" }
      : { text: quietDays >= 1 ? `Quiet ${quietDays}d` : "Waiting", tone: quietDays >= 3 ? "orange" : "grey" };
    const row: LRowProps = {
      id: l.id, source: l.source, name: firstName(l.counterparty) ?? src, subject: readableTitle(l.title), note: how,
      href: null, green: hasMoved ? (ho?.signal ?? change) : nudgeLine,
      acts: hasMoved
        ? [{ kind: "triage", action: "done", label: "Close it", icon: "check", doneLabel: "Closed" },
          l.source_url ? { kind: "link", href: l.source_url, label: src ? `Open in ${src}` : "Open", icon: "open", external: true } : undefined]
        : [person ? { kind: "nudge", label: "Nudge (draft only)", icon: "nudge" } : { kind: "triage", action: "done", label: "Close it", icon: "check", doneLabel: "Closed" },
          { kind: "triage", action: "snooze", snooze: giveIt.toISOString(), label: `Give it till ${giveLabel}`, icon: "clock", doneLabel: `Back ${giveLabel}` }],
      pill, time: shortAgo(l.last_seen_at),
    };
    (hasMoved ? moved : still).push(row);
  }

  // Agents working for you: what they're doing, and where to watch.
  for (const d of running) {
    const title = (d as unknown as { plan?: { title?: string } | null }).plan?.title ?? d.task.split("\n")[0].replace(/^Do this for Kevin: /, "");
    const startedAt = d.started_at ?? d.created_at;
    const row: LRowProps = {
      id: d.id, source: "claude", name: AGENT_LABEL[d.agent] ?? "Agent", subject: title,
      note: `${d.started_by === "auto" ? "I started it" : "you started it"} ${dayWord(startedAt)}`,
      href: d.session_url, green: (d as unknown as { progress?: string | null }).progress ?? null,
      acts: [d.session_url ? { kind: "link", href: d.session_url, label: "Watch it work", icon: "open", external: true } : undefined, undefined],
      pill: { text: d.status === "queued" ? "Starting" : "Moving", tone: "teal" }, time: shortAgo(startedAt),
    };
    (new Date(startedAt).getTime() > briefAt ? moved : still).push(row);
  }
  for (const m of agentMoving) {
    still.push({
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
  const panelItems: RowItem[] = [...loops.map(toRow), ...agentMoving.filter((m) => !loops.some((l) => l.id === m.id)).map((m) => ({ ...m, kind: "they_owe" }))];
  const known = new Set(panelItems.map((i) => i.id));
  const extra = open && !known.has(open) ? await loadRow(open).catch(() => null) : null;
  if (extra) panelItems.unshift(extra);
  const canSend = panelItems.length ? !!(await gmailConnected().catch(() => null)) : false;
  const total = moved.length + still.length;
  const quiet = still.filter((r) => r.pill?.tone === "orange").length;
  return (
    <main className="shell listpage">
      <Nav on="waiting" profile={profile} score={score} counts={{ needs: items.length, waiting: total }} />
      <header className="lp-head">
        <div>
          <h1>Waiting on others</h1>
          <p className="sub">{total ? `${plural(total, "thing")} with other people and agents${moved.length ? ` · ${moved.length} moved since your brief` : ""}${quiet ? ` · ${quiet} gone quiet` : ""}.` : "Nobody owes you anything right now."}</p>
        </div>
      </header>
      <NeedsList items={panelItems} initial={open && (known.has(open) || extra) ? open : null} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} delegates={delegates}
        groups={[{ label: "Moved since your brief", rows: moved }, { label: "Still waiting", rows: still }].filter((g) => g.rows.length)} />
      <p className="lp-foot">Nudge on a row writes a draft for you to send. Hand-offs where you said &ldquo;I nudge, up to twice&rdquo; send on their own, and every one shows on its row.</p>
    </main>
  );
}
