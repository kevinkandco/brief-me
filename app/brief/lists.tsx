"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Wait } from "@/lib/comesback";
import { Rows, type RowItem } from "../rows";
import { DelegatePanel } from "../delegate";
import { HeldRow, type HeldLine } from "../backto";
import type { ComponentProps } from "react";

export type WaitRow = { id: string; who: string; what: string; age: string; url: string | null; days: number; badge?: string; person: boolean;
  /** When it comes back (lib/comesback.ts). */
  wait?: Wait;
  /** Claude's work: when you'll see it, and whether it's done and waiting for that day (lib/backto.ts). */
  when?: string; held?: HeldLine;
  /** Handed to a person from Brief Me: their state and the last thing seen (lib/delegate.ts). */
  handoff?: { state: string; to: string; signal: string | null } };

const HO_LABEL: Record<string, [string, string]> = { looks_done: ["Looks done", "done"], asked: ["Asked you", "asked"], quiet: ["Quiet", "quiet"] };
const changed = (w: WaitRow) => !!w.handoff && w.handoff.state in HO_LABEL;

/** Waiting on others, compact: the first two, the rest one tap away. Hand-offs that changed (looks done, asked you,
 *  gone quiet) come first with a state word and open the hand-off panel. The rest are in the order they come back,
 *  and open the same item panel as everywhere else. */
export function WaitingList({ rows: input, show = 2, items, rowsProps }: { rows: WaitRow[]; show?: number; items: RowItem[]; rowsProps?: Omit<ComponentProps<typeof Rows>, "items"> }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [wait, setWait] = useState<string | null>(null);
  const router = useRouter();
  const at = (w: WaitRow) => (w.wait ? Date.parse(w.wait.at) : Infinity);
  const rows = [...input.filter(changed), ...input.filter((w) => !changed(w)).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)))];
  // The panel comes from <Rows> with its list hidden (as in needslist.tsx). When it closes, refresh the row's date.
  useEffect(() => {
    if (!wait) return;
    let was = false;
    const mo = new MutationObserver(() => {
      const now = document.body.classList.contains("has-ipanel");
      if (was && !now) { setWait(null); router.refresh(); }
      was = now;
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    was = document.body.classList.contains("has-ipanel");
    return () => mo.disconnect();
  }, [wait, router]);
  const list = all ? rows : rows.slice(0, Math.max(show, rows.filter(changed).length));
  return (
    <>
      <ul className="cl">
        {list.map((w) => {
          const lab = w.handoff ? HO_LABEL[w.handoff.state] : undefined;
          if (w.held) return <HeldRow key={w.id} h={w.held} />;
          return (
            <li key={w.id}>
              {w.handoff ? (
                <button type="button" className="cl-row" title={w.handoff.signal ?? undefined} onClick={() => setOpen(w.id)}>
                  <span className="t">{lab ? <span className={`wl-state ${lab[1]}`}>{lab[0]}</span> : null}{w.what}</span>
                  <span className="m">{w.age.replace(" ago", "")}</span>
                </button>
              ) : w.person && items.some((i) => i.id === w.id) ? (
                <button type="button" className="cl-row" onClick={() => setWait(w.id)}>
                  <span className="t">{w.badge ? <em className="badge new">{w.badge}</em> : null}{w.wait ? `${w.wait.who}: ${w.wait.what}` : `${w.who.replace(/\s*<[^>]+>/, "")}: ${w.what}`}</span>
                  <span className="m">{w.wait ? w.wait.day : w.age.replace(" ago", "")}</span>
                </button>
              ) : (
                <div className="cl-row">
                  {w.url ? <a className="t" href={w.url} target="_blank" rel="noreferrer">{w.badge ? <em className="badge new">{w.badge}</em> : null}{w.when ? <>{w.what}<small className="wl-when">{w.when}</small></> : <>{w.who.replace(/\s*<[^>]+>/, "")}: {w.what}</>}</a>
                    : <span className="t">{w.when ? <>{w.what}<small className="wl-when">{w.when}</small></> : <>{w.who}: {w.what}</>}</span>}
                  <span className="m">{w.age.replace(" ago", "")}</span>
                </div>
              )}
            </li>
          );
        })}
        {rows.length > list.length || all ? (
          <li className="more"><button type="button" onClick={() => setAll((a) => !a)}><span>{all ? "Show less" : `${rows.length - list.length} more`}</span><span className="m">{all ? "" : "Show ›"}</span></button></li>
        ) : null}
      </ul>
      {open ? <DelegatePanel loopId={open} onClose={() => setOpen(null)} /> : null}
      {wait ? <div className="panelhost"><Rows {...rowsProps} key={wait} items={items} focus={wait} brief /></div> : null}
    </>
  );
}

export type SlipRow = { id: string; title: string; why: string | null; days: number | null; tool: string | null };

/** Slipping, compact: title and how long it's been rolling. Tap one to open it right here and act on it. */
export function SlipList({ rows, items = [], rowsProps }: { rows: SlipRow[]; items?: RowItem[]; rowsProps?: Omit<ComponentProps<typeof Rows>, "items"> }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="cl">
      {rows.map((r) => {
        const item = items.find((i) => i.id === r.id);
        return (
          <li key={r.id} className={open === r.id ? "open" : undefined}>
            {item ? (
              <button type="button" className="cl-row" title={r.why ?? undefined} aria-expanded={open === r.id} onClick={() => setOpen((o) => (o === r.id ? null : r.id))}>
                <span className="t">{r.title}</span>
                <span className={`m${r.days && r.days >= 14 ? " warn" : ""}`}>{r.days ? `rolled ${r.days} ${r.days === 1 ? "day" : "days"}` : "going stale"}</span>
              </button>
            ) : (
              <Link className="cl-row" href={`/triage?item=${r.id}`} title={r.why ?? undefined}>
                <span className="t">{r.title}</span>
                <span className={`m${r.days && r.days >= 14 ? " warn" : ""}`}>{r.days ? `rolled ${r.days} ${r.days === 1 ? "day" : "days"}` : "going stale"}</span>
              </Link>
            )}
            {item && open === r.id ? <div className="cl-open"><Rows {...rowsProps} items={[item]} focus={item.id} /></div> : null}
          </li>
        );
      })}
    </ul>
  );
}
