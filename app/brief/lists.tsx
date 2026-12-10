"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { draftNudge, prepareSend, saveDraft, sendNow, triage, waitInfo } from "../actions";
import { EmailFrame, ItemPanel, PanelSection } from "../itempanel";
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

type WaitInfo = Awaited<ReturnType<typeof waitInfo>>;

const SRC: Record<string, string> = { gmail: "Gmail", slack: "Slack", notion: "Notion", linear: "Linear", asana: "Asana", github: "GitHub" };
function whenLabel(iso: string | Date | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  const now = new Date();
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Yesterday ${time}`;
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${time}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function dayLabel(iso: string | Date) {
  const d = new Date(iso);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - t.getTime()) / 86_400_000);
  return diff <= 0 ? "later today" : diff === 1 ? "tomorrow" : diff < 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** A plain waiting row, opened in the item panel (Paper PaZ B): where it stands as a short timeline, what Kevin sent
 *  (the real email when there is one), a nudge already drafted, and his call: send it, they handled it, or give it time. */
function WaitPanel({ w, onClose }: { w: WaitRow; onClose: () => void }) {
  const router = useRouter();
  const [info, setInfo] = useState<WaitInfo | undefined>(undefined);
  const [text, setText] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState<"till" | "more" | null>(null);
  const [pend, setPend] = useState<{ to: string; left: number } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sentOnce = useRef(false);
  const [pending, start] = useTransition();
  const who = w.who.replace(/\s*<[^>]+>/, "");
  const name = who.split(/\s+/)[0] || "them";

  useEffect(() => {
    let on = true;
    setInfo(undefined); setText(null); setDrafting(true); setNote(null);
    waitInfo(w.id).then((r) => { if (on) setInfo(r); }).catch(() => { if (on) setInfo(null); });
    draftNudge(w.id).then((r) => { if (on) { if (r.ok && "text" in r && r.text) setText(r.text); setDrafting(false); } }).catch(() => { if (on) setDrafting(false); });
    return () => { on = false; if (timer.current) clearInterval(timer.current); };
  }, [w.id]);

  const act = (action: string, snooze?: string) => start(async () => { await triage(w.id, action, snooze); router.refresh(); onClose(); });
  const canSend = info?.source === "gmail" || info?.source === "slack";
  const sendNudge = () => {
    if (!text?.trim() || sentOnce.current || pend) return;
    start(async () => {
      const r = await prepareSend(w.id);
      if (!r.ok || !r.to) { setNote(r.error ?? "Can't send this one from here. Save it to drafts instead."); return; }
      const to = r.to;
      let left = 10;
      setPend({ to, left });
      timer.current = setInterval(() => {
        left -= 1;
        if (left > 0) { setPend({ to, left }); return; }
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setPend(null);
        if (sentOnce.current) return;
        sentOnce.current = true;
        start(async () => {
          const s = await sendNow(w.id, text, to, false);
          if (s.ok) { setNote(`Nudge sent to ${to.replace(/\s*<[^>]+>/, "")}`); router.refresh(); setTimeout(onClose, 1400); }
          else { sentOnce.current = false; setNote(s.error ?? "Didn't send"); }
        });
      }, 1000);
    });
  };
  const undo = () => { if (timer.current) clearInterval(timer.current); timer.current = null; setPend(null); };

  const src = info?.source ? SRC[info.source] ?? info.source : null;
  const sentWhen = whenLabel(info?.sentAt);
  const sinceWhen = whenLabel(info?.since);
  const lede = info === undefined ? null
    : info?.sentAt ? `You replied ${sentWhen?.toLowerCase().startsWith("today") ? "today" : sentWhen?.toLowerCase().startsWith("yesterday") ? "yesterday" : `on ${sentWhen}`}. The ball is with ${name} now${info.why ? `: ${info.why.replace(/\.$/, "")}.` : "."}`
    : info?.why ?? info?.summary ?? null;

  return (
    <ItemPanel onClose={onClose} label="Waiting on others" eyebrow={`Waiting on ${name} · ${w.days ? `${w.days} ${w.days === 1 ? "day" : "days"}` : "today"}`}
      tone={w.days >= 3 ? "now" : "green"} title={w.what} lede={lede} openHref={w.url} openLabel={info?.source === "gmail" ? "Open in Gmail" : "Open"}
      footer={
        <>
          {canSend ? (
            <button type="button" className="primary" disabled={pending || !!pend || !text?.trim()} onClick={sendNudge}>Send nudge</button>
          ) : null}
          <button type="button" className={canSend ? "" : "primary"} disabled={pending} onClick={() => act("done")}>{name} handled it</button>
          <span className="ip-pop">
            <button type="button" className={`ghost${menu === "till" ? " on" : ""}`} aria-expanded={menu === "till"} onClick={() => setMenu((m) => (m === "till" ? null : "till"))}>Give it till ▾</button>
            {menu === "till" ? (
              <div className="tri-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => act("snooze", "tomorrow")}><span>Tomorrow</span></button>
                <button type="button" role="menuitem" onClick={() => act("snooze", "next_week")}><span>Next week</span></button>
              </div>
            ) : null}
          </span>
          <span className="ip-pop">
            <button type="button" className={`ghost more-btn${menu === "more" ? " on" : ""}`} aria-label="More" aria-expanded={menu === "more"} onClick={() => setMenu((m) => (m === "more" ? null : "more"))}>···</button>
            {menu === "more" ? (
              <div className="tri-pop" role="menu">
                {text ? <button type="button" role="menuitem" onClick={() => { setMenu(null); start(async () => { const r = await saveDraft(w.id, text); setNote(r.ok ? "Nudge saved to your drafts" : "Couldn't save it"); }); }}><span>Save nudge to drafts</span></button> : null}
                {text ? <button type="button" role="menuitem" onClick={() => { setMenu(null); navigator.clipboard?.writeText(text).then(() => setNote("Nudge copied")).catch(() => null); }}><span>Copy nudge</span></button> : null}
                <button type="button" role="menuitem" onClick={() => act("dismiss")}><span>Stop waiting on this</span></button>
              </div>
            ) : null}
          </span>
          <span className="sp" />
          {pend ? <span className="hint" role="status">Sending to {pend.to.replace(/\s*<[^>]+>/, "")} in {pend.left}s · <button type="button" className="link" onClick={undo}>Undo</button></span>
            : note ? <span className="hint" role="status">{note}</span>
            : null}
        </>
      }>
      <ol className="ip-tl">
        <li className="done">
          <i aria-hidden />
          <div>
            <p>{info?.sentAt ? `You replied to ${name}` : `${name} has the next step`}</p>
            <small>{[info?.sentAt ? sentWhen : sinceWhen ? `Since ${sinceWhen.toLowerCase()}` : w.age, src].filter(Boolean).join(" · ")}</small>
          </div>
        </li>
        <li>
          <i aria-hidden />
          <div>
            <p>No reply yet. {info?.back ? `I'll bring it back ${dayLabel(info.back)} if it's still quiet.` : "I'll tell you as soon as they answer."}</p>
            <small>{src ? `Watching this ${info?.source === "gmail" ? "email thread" : `${src} thread`}` : "Watching for an answer"}</small>
          </div>
        </li>
      </ol>

      <PanelSection label="If you want to nudge" rule aside={canSend && text ? <span>Goes to {name} only · 10s to undo</span> : undefined}>
        {drafting ? <p className="ip-note" aria-busy="true">Writing a nudge…</p>
          : text !== null ? <textarea className="ip-draft" rows={Math.min(8, Math.max(3, Math.ceil(text.length / 60) + 1))} value={text} onChange={(e) => setText(e.target.value)} disabled={!!pend} />
          : <div className="btns"><button type="button" className="ghost" onClick={() => setText("")}>Write one</button></div>}
      </PanelSection>

      {info === undefined ? <p className="ip-note" aria-busy="true">Loading what you sent…</p> : info?.mail ? (
        <PanelSection label="What you sent">
          <div className="ip-mail">
            <div className="ip-mail-in">
              <div className="ip-mail-h"><span><b>You</b>{info.mail.to ? ` to ${info.mail.to.split(/,\s*/).map((t) => t.replace(/\s*<[^>]+>$/, "").replace(/"/g, "").trim()).join(", ")}` : ""}</span><span>{sentWhen}</span></div>
              <EmailFrame html={info.mail.html} text={info.mail.text} />
            </div>
          </div>
        </PanelSection>
      ) : info?.sent ? (
        <PanelSection label="What you sent">
          <blockquote className="ip-quote">{info.sent}</blockquote>
        </PanelSection>
      ) : info?.yourPart ? (
        <PanelSection label="Your part"><p className="ip-quote-p">{info.yourPart}</p></PanelSection>
      ) : null}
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
