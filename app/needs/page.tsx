import Link from "next/link";
import { Nav } from "../nav";
import type { LRowProps, RowAct, Tone } from "../lrow";
import { NeedsList } from "../needslist";
import { canWriteNow } from "@/lib/reply";
import { gmailConnected } from "@/lib/gmail";
import { focusRank } from "@/lib/focus";
import { dayShape, hm, hmFull } from "@/lib/day";
import { loadToday, plural } from "@/lib/today";
import { firstName, shortAgo, SOURCE_NAME, tomorrowNine } from "@/lib/listfmt";
import type { RowItem } from "../rows";

export const dynamic = "force-dynamic";

/** The pill says where the item stands, in one or two words. */
function pill(it: RowItem): { text: string; tone: Tone } {
  if (it.urgency === "now") return { text: "Now", tone: "orange" };
  if (it.due) return { text: `Due ${it.due}`, tone: "yellow" };
  if (it.draft_text) return { text: "Draft ready", tone: "teal" };
  if (it.urgency === "today") return { text: "Today", tone: "yellow" };
  return { text: "This week", tone: "grey" };
}

function row(it: RowItem, later: string): LRowProps {
  const src = SOURCE_NAME[it.source ?? ""] ?? null;
  // The main action: the reply that's ready, else the source, else Later. The second is always Done.
  const main: RowAct = it.draft_text
    ? { kind: "link", href: `/triage?item=${it.id}`, label: "Review the reply", icon: "reply" }
    : it.source_url
      ? { kind: "link", href: it.source_url, label: src ? `Open in ${src}` : "Open", icon: "open", external: true }
      : { kind: "triage", action: "snooze", snooze: later, label: "Later (tomorrow 9 AM)", icon: "clock", doneLabel: "Moved to tomorrow" };
  const isAgent = it.source === "claude" || it.source === "codex";
  return {
    id: it.id, source: it.source, name: isAgent ? (it.counterparty ?? "Claude").replace(/^(Claude|Codex): /, "") : firstName(it.counterparty) ?? src,
    subject: it.title, href: `/triage?item=${it.id}`,
    note: it.linked?.length ? `+${it.linked.length} related` : null,
    green: it.change ?? it.context?.change ?? null,
    acts: [main, { kind: "triage", action: "done", label: "Done", icon: "check" }],
    pill: pill(it), time: shortAgo(it.last ?? it.first),
  };
}

/**
 * Needs you (Paper C, Dec 10): every item, grouped by when you can do it, in the standard list rows. Tapping a
 * row opens the item; Triage goes one by one. Nothing is hidden behind "+N more".
 */
export default async function NeedsPage() {
  const [t, shape] = await Promise.all([loadToday(), dayShape().catch(() => null)]);
  const { items, profile, score, waitingRows } = t;
  const later = tomorrowNine();
  const nextCall = shape?.nextBusy ?? null;
  const win = shape?.windows.find((w) => w.end - w.start >= 30 * 60_000) ?? null;
  const rank = (i: RowItem) => (focusRank(i.context) ?? 9) * 10 + (i.urgency === "now" ? 0 : i.urgency === "today" ? 1 : 2);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  const first = sorted.filter((i) => i.urgency === "now" || focusRank(i.context) !== null);
  const today = sorted.filter((i) => !first.includes(i) && i.urgency === "today");
  const week = sorted.filter((i) => !first.includes(i) && !today.includes(i));
  const urgent = items.filter((i) => i.urgency === "now").length;
  const canSend = items.length ? !!(await gmailConnected().catch(() => null)) : false;

  return (
    <main className="shell listpage">
      <Nav on="needs" profile={profile} score={score} counts={{ needs: items.length, waiting: waitingRows.length, next: nextCall ? hm(nextCall.start) : null }} />
      <header className="lp-head">
        <div>
          <h1>What needs your attention</h1>
          <p className="sub">{items.length ? `${plural(items.length, "thing")}${urgent ? ` · ${urgent} before ${nextCall ? `your ${hmFull(nextCall.start)} call` : "anything else"}` : ""}. Everything else is handled.` : "Nothing needs you. I'll hold anything that can wait."}</p>
        </div>
        {items.length ? <Link className="btn primary" href="/triage?one">Triage {items.length}</Link> : null}
      </header>
      <NeedsList items={items} canWrite={canWriteNow()} canSend={canSend} later={profile.later_defaults} groups={[
        { label: nextCall ? `Before your ${hmFull(nextCall.start)} call` : "First", rows: first.map((i) => row(i, later)) },
        { label: win ? `Today · fits your ${hm(win.start)}–${hm(win.end)} window` : "Today", rows: today.map((i) => row(i, later)) },
        { label: "This week", rows: week.map((i) => row(i, later)) },
      ].filter((g) => g.rows.length)} />
      {!items.length ? <p className="lp-empty">You&apos;re caught up.</p> : null}
    </main>
  );
}
