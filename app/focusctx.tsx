"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { focusContext } from "./actions";
import { ClaudeAskPanel } from "./claudeask";
import { ItemPanel } from "./itempanel";
import { PanelEmail, type RowItem } from "./rows";
import { NotionPanel } from "./notionpanel";
import type { FocusCtx } from "@/lib/focusctx";

const NOTION = /^https?:\/\/([a-z0-9-]+\.)*notion\.(so|site|com)\//i;

// Flipping back to a task shouldn't wait on Gmail again.
const cache = new Map<string, FocusCtx | null>();

/**
 * Under the task in Focus (Kevin, Dec 15): what you need to do it, without leaving. One quiet line on what it is,
 * then the links you'd act on (the email's Upgrade or Pay button, the doc a task links to) and the email itself,
 * which opens in the right panel. Shows nothing when there's nothing beyond the title.
 */
export function FocusContext({ taskKey, title, next }: { taskKey: string | null; title: string | null; /** What to go to once a Claude question is answered. */ next?: ReactNode }) {
  const [ctx, setCtx] = useState<FocusCtx | null>(() => (taskKey ? cache.get(taskKey) ?? null : null));
  const [reading, setReading] = useState(false);
  const [doc, setDoc] = useState<{ url: string; label: string } | null>(null);
  useEffect(() => {
    setReading(false); setDoc(null);
    if (!taskKey || !(taskKey.startsWith("loop:") || taskKey.startsWith("task:"))) { setCtx(null); return; }
    if (cache.has(taskKey)) { setCtx(cache.get(taskKey) ?? null); return; }
    setCtx(null);
    let on = true;
    focusContext(taskKey, title).then((c) => { cache.set(taskKey, c); if (on) setCtx(c); }).catch(() => null);
    return () => { on = false; };
  }, [taskKey, title]);
  if (!ctx || ctx.key !== taskKey) return null;
  if (ctx.claude) return <ClaudeContext key={ctx.key} ctx={ctx} claude={ctx.claude} next={next} />;
  // The title already opens a task in its task tool, so a bare "Open in Sunsama" would say nothing new.
  const openSource = !ctx.emailLoop && ctx.sourceUrl && ctx.source !== "Sunsama" && !ctx.links.length;
  if (!ctx.about && !ctx.links.length && !ctx.emailLoop && !openSource) return null;
  return (
    <div className="fx">
      {ctx.about ? <p className="fx-about">{ctx.about}</p> : null}
      {ctx.links.length || ctx.emailLoop || openSource ? (
        <div className="fx-links">
          {ctx.links.map((l) => NOTION.test(l.url) ? (
            // A Notion page opens in the panel to read and comment on (Paper Pa1P F); Notion ↗ is in its bar.
            <button key={l.url} type="button" className="fx-pill" onClick={() => setDoc({ url: l.url, label: l.label })} title={l.url}>
              <b>{l.label}</b><small>Notion</small>
            </button>
          ) : (
            <a key={l.url} className={`fx-pill${l.kind === "action" ? " act" : ""}`} href={l.url} target="_blank" rel="noreferrer noopener" title={l.url}>
              <b>{l.label}</b><small>{l.host}</small><i aria-hidden>↗</i>
            </a>
          ))}
          {ctx.emailLoop ? <button type="button" className="fx-pill" onClick={() => setReading(true)}><b>Read the email</b></button> : null}
          {openSource ? <a className="fx-pill" href={ctx.sourceUrl!} target="_blank" rel="noreferrer"><b>Open in {ctx.source}</b><i aria-hidden>↗</i></a> : null}
        </div>
      ) : null}
      {doc && typeof document !== "undefined" ? createPortal(<NotionPanel url={doc.url} label={doc.label} onClose={() => setDoc(null)} />, document.body) : null}
      {reading && ctx.emailLoop && typeof document !== "undefined" ? createPortal(<EmailPanel ctx={ctx} onClose={() => setReading(false)} />, document.body) : null}
    </div>
  );
}

/** Panels you closed yourself stay closed for the rest of this visit. */
const closed = new Set<string>();

/**
 * A Claude chat (Paper Pa2D): what it asked opens beside Focus by itself on a wide screen, since the title alone never
 * says what to do. Closed, or on a phone, one button opens it.
 */
function ClaudeContext({ ctx, claude, next }: { ctx: FocusCtx; claude: { id: string; asks: boolean }; next?: ReactNode }) {
  const [open, setOpen] = useState(() => !closed.has(claude.id) && typeof window !== "undefined" && window.matchMedia("(min-width:901px)").matches);
  const close = useCallback(() => { closed.add(claude.id); setOpen(false); }, [claude.id]);
  return (
    <>
      {open ? createPortal(<ClaudeAskPanel id={claude.id} title={ctx.title ?? "Claude"} url={ctx.sourceUrl} onClose={close} next={next} />, document.body) : (
        <div className="fx fx-ca"><button type="button" className="fx-pill act ca-open" onClick={() => setOpen(true)}><b>{claude.asks ? "See what Claude asked" : "See where it left off"}</b></button></div>
      )}
    </>
  );
}

function EmailPanel({ ctx, onClose }: { ctx: FocusCtx; onClose: () => void }) {
  const it = { id: ctx.emailLoop!, title: ctx.title ?? "", source: "gmail", source_url: ctx.sourceUrl, why: ctx.why, summary: ctx.about, context: {} } as unknown as RowItem;
  return (
    <ItemPanel onClose={onClose} eyebrow="You're working on this" title={ctx.title} lede={ctx.why} openHref={ctx.sourceUrl} openLabel="Gmail" label={ctx.title ?? "The email"}>
      <PanelEmail it={it} />
    </ItemPanel>
  );
}

/** Hand Focus a context it already has (a server render, or a local preview), so it shows without a fetch. */
export function primeFocusContext(ctx: FocusCtx) { cache.set(ctx.key, ctx); }
