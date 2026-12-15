"use client";

import { useEffect, useRef, useState } from "react";
import { notionAddComment, notionPageComments, notionPageView } from "./actions";
import { ItemPanel } from "./itempanel";
import { Markdown } from "./mdview";
import type { NComment, NPage } from "@/lib/notionpage";
import "./notionpanel.css";

const when = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Date.now() - d.getTime() < 6 * 86_400_000
    ? d.toLocaleDateString("en-US", { weekday: "short", timeZone: "America/Los_Angeles" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" });
};

const Bubble = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
);

/**
 * A Notion page in the right panel (Kevin, Dec 15, Paper Pa1P F): read it in Brief Me's type, see comments under
 * the line they're on, reply, comment on any line (hover › Comment) or on the whole page from the footer.
 * Nothing is edited on the page itself. Comments show in Notion as the Brief Me integration.
 */
export function NotionPanel({ url, label, onClose }: { url: string; label?: string; onClose: () => void }) {
  const [page, setPage] = useState<NPage | null>(null);
  const [comments, setComments] = useState<NComment[] | null>(null);
  const [open, setOpen] = useState<string | null>(null); // the line whose comments (or new comment) are open
  useEffect(() => {
    let on = true;
    setPage(null); setComments(null);
    notionPageView(url).then((p) => {
      if (!on) return;
      setPage(p);
      if (p.ok) notionPageComments(p.id, p.blocks.filter((b) => b.commentable).map((b) => b.id)).then((c) => { if (on) setComments(c); }).catch(() => on && setComments([]));
    }).catch(() => on && setPage({ ok: false, reason: "error", url }));
    return () => { on = false; };
  }, [url]);

  const title = page?.ok ? page.title : label ?? "Notion page";
  if (!page || !page.ok) {
    return (
      <ItemPanel onClose={onClose} eyebrow="Notion" title={title} openHref={url} openLabel="Notion" label={title}>
        {!page ? <p className="ip-note" aria-busy="true">Opening the page…</p>
          : page.reason === "not_shared" ? <p className="nb-why">Brief Me can&apos;t see this page yet. In Notion, open the page&apos;s ••• menu › Connections and add Brief Me. Then it opens here. <a href={url} target="_blank" rel="noreferrer">Open in Notion ↗</a></p>
          : page.reason === "no_token" ? <p className="nb-why">Notion isn&apos;t connected to Brief Me yet, so this page opens in Notion. <a href={url} target="_blank" rel="noreferrer">Open in Notion ↗</a></p>
          : <p className="nb-why">I couldn&apos;t open this page just now. <a href={url} target="_blank" rel="noreferrer">Open in Notion ↗</a></p>}
      </ItemPanel>
    );
  }

  const byBlock = new Map<string, NComment[]>();
  for (const c of comments ?? []) if (c.block) byBlock.set(c.block, [...(byBlock.get(c.block) ?? []), c]);
  const onPage = (comments ?? []).filter((c) => !c.block);
  const count = comments?.length ?? 0;
  const added = (c: NComment) => setComments((cs) => [...(cs ?? []), c]);
  const eyebrow = ["Notion", page.edited ? `edited ${when(page.edited)}${page.editedBy ? ` by ${page.editedBy}` : ""}` : null, comments ? `${count} ${count === 1 ? "comment" : "comments"}` : null].filter(Boolean).join(" · ");

  return (
    <ItemPanel onClose={onClose} eyebrow={eyebrow} title={page.title} openHref={page.url} openLabel="Notion" label={page.title}
      footer={<Composer placeholder="Comment on the page…" note="Shows in Notion as Brief Me" send={(text) => notionAddComment({ pageId: page.id, text })} onSent={added} />}>
      <div className="nb">
        {page.blocks.length ? page.blocks.map((b) => {
          const cs = byBlock.get(b.id) ?? [];
          const isOpen = open === b.id;
          return (
            <div key={b.id} className={`nb-b${cs.length ? " has" : ""}${isOpen ? " open" : ""}`}>
              <div className="nb-line">
                <div className="nb-md"><Markdown md={b.md || " "} /></div>
                {b.commentable ? (
                  <button type="button" className={`nb-c${cs.length ? " n" : ""}`} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : b.id)} aria-label={cs.length ? `${cs.length} comments` : "Comment on this line"}>
                    {cs.length ? <><Bubble />{cs.length}</> : "Comment"}
                  </button>
                ) : null}
              </div>
              {isOpen || cs.length ? (
                <Thread comments={cs} open={isOpen} onOpen={() => setOpen(b.id)}
                  send={(text) => notionAddComment({ pageId: page.id, blockId: b.id, discussion: cs[cs.length - 1]?.discussion ?? null, text })} onSent={added} />
              ) : null}
            </div>
          );
        }) : <p className="ip-note">This page is empty.</p>}
        {comments === null ? <p className="ip-note" aria-busy="true">Loading comments…</p> : null}
        {onPage.length ? (
          <div className="nb-pagec">
            <div className="ip-sec-h"><span>On the page</span></div>
            <Thread comments={onPage} open send={(text) => notionAddComment({ pageId: page.id, discussion: onPage[onPage.length - 1].discussion, text })} onSent={added} />
          </div>
        ) : null}
      </div>
    </ItemPanel>
  );
}

type Send = (text: string) => Promise<{ ok: true; comment: NComment } | { ok: false; error: string }>;

/** Comments under a line, oldest first, then a reply box once you open it. */
function Thread({ comments, open, onOpen, send, onSent }: { comments: NComment[]; open: boolean; onOpen?: () => void; send: Send; onSent: (c: NComment) => void }) {
  return (
    <div className="nb-t">
      {comments.map((c) => (
        <div key={c.id} className="nb-cm">
          <div className="nb-by"><b>{c.by}</b> · {when(c.at)}</div>
          <div className="nb-tx">{c.text}</div>
        </div>
      ))}
      {open ? <Composer autoFocus placeholder={comments.length ? "Reply…" : "Comment on this line…"} action={comments.length ? "Reply" : "Comment"} send={send} onSent={onSent} />
        : <button type="button" className="nb-rep" onClick={onOpen}>Reply</button>}
    </div>
  );
}

function Composer({ placeholder, note, action = "Comment", autoFocus = false, send, onSent }: { placeholder: string; note?: string; action?: string; autoFocus?: boolean; send: Send; onSent: (c: NComment) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (autoFocus) ref.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const go = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setErr(null);
    const r = await send(text).catch((e: Error) => ({ ok: false as const, error: e.message }));
    setBusy(false);
    if (r.ok) { onSent(r.comment); setText(""); } else setErr(r.error);
  };
  return (
    <div className="nb-comp">
      <div className="nb-box">
        <textarea ref={ref} rows={1} value={text} placeholder={placeholder} aria-label={placeholder} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void go(); } }} />
        <button type="button" disabled={!text.trim() || busy} onClick={go}>{busy ? "Posting…" : <>{action} <span aria-hidden>↵</span></>}</button>
      </div>
      {err ? <p className="nb-err" role="alert">{err}</p> : note ? <p className="nb-note">{note}</p> : null}
    </div>
  );
}
