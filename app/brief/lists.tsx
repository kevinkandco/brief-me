"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { draftNudge, saveDraft, triage } from "../actions";
import { ItemPanel, PanelFacts, PanelSection } from "../itempanel";
import { Rows, type RowItem } from "../rows";
import { DelegatePanel } from "../delegate";
import type { ComponentProps } from "react";

export type WaitRow = { id: string; who: string; what: string; age: string; url: string | null; days: number; badge?: string; person: boolean;
  /** Handed to a person from Brief Me: their state and the last thing seen (lib/delegate.ts). */
  handoff?: { state: string; to: string; signal: string | null } };

/** A drafted follow-up, shown in place. Save puts it in drafts; Brief Me never sends it. */
function Nudge({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saved" | "copied" | "error">("idle");
  const [pending, start] = useTransition();
  if (text === null) {
    return (
      <button type="button" className="nudge-btn" disabled={pending} onClick={() => start(async () => {
        const r = await draftNudge(id);
        if (r.ok && r.text) setText(r.text); else setState("error");
      })}>{pending ? "Writing…" : state === "error" ? "Couldn't draft" : "Nudge"}</button>
    );
  }
  return (
    <div className="nudge-box">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} />
      <div className="nudge-acts">
        <button type="button" className="link" disabled={pending} onClick={() => start(async () => { const r = await saveDraft(id, text); setState(r.ok ? "saved" : "error"); })}>{state === "saved" ? "Saved to drafts" : "Save to drafts"}</button>
        <button type="button" className="link quiet" onClick={() => { navigator.clipboard?.writeText(text).then(() => setState("copied")).catch(() => null); }}>{state === "copied" ? "Copied" : "Copy"}</button>
        <button type="button" className="link quiet" onClick={() => setText(null)}>Cancel</button>
      </div>
    </div>
  );
}

const HO_LABEL: Record<string, [string, string]> = { looks_done: ["Looks done", "done"], asked: ["Asked you", "asked"], quiet: ["Quiet", "quiet"] };
const changed = (w: WaitRow) => !!w.handoff && w.handoff.state in HO_LABEL;

/** Waiting on others, compact: the first two, the rest one tap away. Hand-offs that changed (looks done, asked you,
 *  gone quiet) come first with a state word and open the hand-off panel. Stale people rows get a Nudge. */
export function WaitingList({ rows: input, show = 2 }: { rows: WaitRow[]; show?: number }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [wait, setWait] = useState<WaitRow | null>(null);
  const rows = [...input.filter(changed), ...input.filter((w) => !changed(w))];
  const list = all ? rows : rows.slice(0, Math.max(show, rows.filter(changed).length));
  return (
    <>
      <ul className="cl">
        {list.map((w) => {
          const lab = w.handoff ? HO_LABEL[w.handoff.state] : undefined;
          return (
            <li key={w.id}>
              {w.handoff ? (
                <button type="button" className="cl-row" title={w.handoff.signal ?? undefined} onClick={() => setOpen(w.id)}>
                  <span className="t">{lab ? <span className={`wl-state ${lab[1]}`}>{lab[0]}</span> : null}{w.what}</span>
                  <span className="m">{w.age.replace(" ago", "")}</span>
                </button>
              ) : w.person ? (
                <button type="button" className="cl-row" onClick={() => setWait(w)}>
                  <span className="t">{w.badge ? <em className="badge new">{w.badge}</em> : null}{w.who.replace(/\s*<[^>]+>/, "")}: {w.what}</span>
                  <span className="m">{w.age.replace(" ago", "")}{w.days >= 3 ? " · quiet" : ""}</span>
                </button>
              ) : (
                <div className="cl-row">
                  {w.url ? <a className="t" href={w.url} target="_blank" rel="noreferrer">{w.badge ? <em className="badge new">{w.badge}</em> : null}{w.who.replace(/\s*<[^>]+>/, "")}: {w.what}</a>
                    : <span className="t">{w.who}: {w.what}</span>}
                  <span className="m">{w.age.replace(" ago", "")}{w.person && w.days >= 2 ? <> · <Nudge id={w.id} /></> : null}</span>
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
      {wait ? <WaitPanel w={wait} onClose={() => setWait(null)} /> : null}
    </>
  );
}

/** A plain waiting row, opened in the item panel (Paper PaZ B): where it stands, a nudge to read first, and Kevin's call. */
function WaitPanel({ w, onClose }: { w: WaitRow; onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const who = w.who.replace(/\s*<[^>]+>/, "");
  const name = who.split(/\s+/)[0] || "them";
  const act = (action: string, snooze?: string) => start(async () => { await triage(w.id, action, snooze); router.refresh(); onClose(); });
  return (
    <ItemPanel onClose={onClose} label="Waiting on others" eyebrow={`Waiting on ${name} · ${w.days ? `${w.days} ${w.days === 1 ? "day" : "days"}` : "today"}`}
      tone={w.days >= 3 ? "now" : undefined} title={w.what} openHref={w.url} openLabel="Open"
      footer={
        <>
          <button type="button" className="primary" disabled={pending} onClick={() => act("done")}>{name} handled it</button>
          <button type="button" className="ghost" disabled={pending} onClick={() => act("snooze", "tomorrow")}>Give it till tomorrow</button>
          <button type="button" className="ghost" disabled={pending} onClick={() => act("snooze", "next_week")}>Next week</button>
        </>
      }>
      <PanelFacts rows={[["Since", w.age], ["Reply", "Nothing back yet", true]]} />
      <PanelSection label="Nudge" aside={text === null ? undefined : <button type="button" onClick={() => setText(null)}>Cancel</button>}>
        {text === null ? (
          <div className="btns">
            <button type="button" className="ghost" disabled={pending} onClick={() => start(async () => {
              const r = await draftNudge(w.id);
              if (r.ok && "text" in r && r.text) setText(r.text); else setNote("Couldn't draft one");
            })}>{pending ? "Writing…" : `Draft a nudge to ${name}`}</button>
          </div>
        ) : (
          <>
            <textarea className="dg-note" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="btns">
              <button type="button" className="primary" disabled={pending || !text.trim()} onClick={() => start(async () => { const r = await saveDraft(w.id, text); setNote(r.ok ? "Saved to your drafts. Send it from there." : "Couldn't save it"); })}>Save to drafts</button>
              <button type="button" className="ghost" onClick={() => { navigator.clipboard?.writeText(text).then(() => setNote("Copied")).catch(() => null); }}>Copy</button>
            </div>
          </>
        )}
        {note ? <p className="ip-note">{note}</p> : null}
      </PanelSection>
    </ItemPanel>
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
