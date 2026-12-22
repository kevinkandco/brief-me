"use client";

import { ReadMusicItem, ReadMusicLine, useReadMusic } from "../../readmusic";
import type { Now } from "@/lib/spotify";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useRef, useState, useTransition } from "react";
import { keepFocus, noteAction, setMode } from "../../actions";
import { alwaysAction, forwardReadAction, moveOnAction, progressAction, readingOnAction, readStateAction } from "../../actions/reading";
import { EmailFrame, ItemPanel } from "../../itempanel";
import { MailComposer } from "../../mailcomposer";
import { useNow } from "../../live";
import { AddButton, IssueLink, SenderIssues, dayOf, useAdds, useMore, type Adds, type Who } from "../../readmore";
import type { Issue } from "@/lib/readmore";
import "../../reading.css";

/**
 * The reader (Dec 21): one newsletter, one column, nothing to click away to. In a reading block or after Start
 * reading it runs inside Focus, so pings are held the same way. E is done, L keeps it for later; the end of one
 * leads to the next. What's next floats in from the right edge, like the calendar in Focus.
 */

type T = { thread: string; title: string; from: string; minutes: number | null };
const SIZES = [17, 20, 23, 26];
type Look = { size: number; sans: boolean };
const LOOK = "bm_reader";
/** Reading while a mode is on, without touching it: Away, Vacation, or a break from the task you're focusing on. */
export type Aside = { mode: string; until: string | null; untilLabel: string | null; task: string | null };
const NAME: Record<string, string> = { focus: "Focus", away: "Away", vacation: "Vacation" };
const span = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} min`);

/**
 * The writing itself. Rebuilt from the email by lib/article.ts: only plain text tags, every value escaped, no scripts or styles.
 * Memoized because React rewrites innerHTML on every render, even when it's the same: the reader's clock ticks
 * every 15 seconds, and each tick threw the article away and loaded its pictures again, which showed as a flicker.
 */
const Body = memo(function Body({ html }: { html: string }) {
  return <div className="rd-body" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function Reader({ thread, title, from, sender, at, url, article, original, webUrl, progress, tasks, more, always, live, until, inBlock, others, aside, mac, music }: {
  thread: string; title: string; from: string; sender: string; at: string; url: string | null;
  article: { html: string; minutes: number } | null; original: string | null; webUrl: string | null; progress: number;
  tasks: (T & { done: boolean })[]; more: T[]; always: boolean; live: boolean; until: string | null; inBlock: boolean; others: number; aside: Aside | null; /** In the Mac app's window. */ mac: boolean; music: Now | null;
}) {
  const router = useRouter();
  const now = useNow(15_000);
  const mu = useReadMusic(music, !live);
  const { leave } = mu;
  const [mounted, setMounted] = useState(false);
  const [pending, start] = useTransition();
  const [over, setOver] = useState<false | "done" | "later">(false);
  const [full, setFull] = useState(!article);
  const [list, setList] = useState(false);
  const [aa, setAa] = useState(false);
  const [look, setLook] = useState<Look>({ size: 1, sans: false });
  const [fwd, setFwd] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isAlways, setAlways] = useState(always);
  const [all, setAll] = useState(false);
  const [pace, setPace] = useState<string | null>(null);
  // In a sitting, what you add joins it, so it comes up next.
  const adds = useAdds(live ? (t) => readingOnAction(t, true) : undefined);
  const bar = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLElement>(null);
  const at01 = useRef(progress);
  const say = (m: string) => { setToast(m); window.setTimeout(() => setToast(null), 2600); };

  const i = tasks.findIndex((t) => t.thread === thread);
  const left = [...tasks.slice(i + 1), ...tasks.slice(0, Math.max(0, i))].filter((t) => !t.done && t.thread !== thread);
  const next = left[0] ?? null;
  // What floats on the right: the next one, then everything else you picked.
  const rest = tasks.filter((t) => t.thread !== thread && t.thread !== next?.thread);
  const hasSide = !over && (!!next || rest.length > 0 || more.length > 0);

  useEffect(() => {
    setMounted(true);
    try { const v = JSON.parse(localStorage.getItem(LOOK) ?? "null") as Look | null; if (v && v.size >= 0 && v.size < SIZES.length) setLook({ size: v.size, sans: !!v.sans }); } catch { /* default */ }
  }, []);
  // This is the one you're on now, so home and the Mac app come back to it.
  useEffect(() => { if (live) readingOnAction(thread).catch(() => null); }, [live, thread]);
  const setL = (l: Look) => { setLook(l); try { localStorage.setItem(LOOK, JSON.stringify(l)); } catch { /* private mode */ } };

  // How far through: the green line, and where to pick it up if you leave halfway.
  useEffect(() => {
    let raf = 0, saved = at01.current;
    const read = () => {
      raf = 0;
      const el = art.current;
      if (!el) return;
      const end = el.offsetTop + el.offsetHeight - window.innerHeight;
      const p = end <= 0 ? 1 : Math.max(0, Math.min(1, window.scrollY / end));
      at01.current = p;
      if (bar.current) bar.current.style.width = `${p * 100}%`;
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(read); };
    const save = () => { if (Math.abs(at01.current - saved) > 0.03) { saved = at01.current; progressAction(thread, saved).catch(() => null); } };
    // Fonts first, so the place you left is where it was.
    document.fonts.ready.then(() => {
      const el = art.current;
      if (el && progress > 0.05 && progress < 0.95 && window.scrollY < 10) window.scrollTo(0, progress * (el.offsetTop + el.offsetHeight - window.innerHeight));
      read();
    });
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    const t = setInterval(save, 10_000);
    const hide = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); document.removeEventListener("visibilitychange", hide); clearInterval(t); if (raf) cancelAnimationFrame(raf); };
  }, [thread, progress]);

  // Where closing goes: back to the mode you're in, or to Reading.
  const out = aside ? "/" : "/read";
  const pause = aside?.mode === "focus"; // a break from a task: one newsletter, then back to it
  const move = useCallback((how: "done" | "later", stop = false) => {
    if (pending) return;
    start(async () => {
      const r = await moveOnAction(thread, how);
      if (!r.ok) { say(r.error); return; }
      if (stop) { if (live) { const f = new FormData(); f.set("mode", ""); await setMode(f); } else { await leave(); router.push(out); } return; }
      if (r.next) { window.scrollTo(0, 0); router.push(`/read/${r.next}`); }
      else if (r.others) { await leave(); router.push("/"); }
      else { window.scrollTo(0, 0); setOver(how); }
    });
  }, [pending, thread, live, router, out, leave]);
  const open = (t: string, add = false) => start(async () => { if (add && live) await readingOnAction(t, true); if (!add || over) router.push(`/read/${t}`); else { if (!live) await readStateAction(t, "next"); router.refresh(); say(live ? "Added to this sitting" : "Added to Up next"); } });
  const end = () => { if (!live) { start(async () => { await progressAction(thread, at01.current).catch(() => null); await leave(); router.push(out); }); return; } start(async () => { await progressAction(thread, at01.current).catch(() => null); const f = new FormData(); f.set("mode", ""); await setMode(f); }); };

  const busy = fwd !== null || note !== null || all;
  // Before the app's own keys, so E and L mean this newsletter here.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || busy || mu.open || over) return;
      const a = e.target as HTMLElement | null;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return;
      if (document.querySelector("[role=dialog][aria-modal=true]")) return;
      const k = e.key.toLowerCase();
      if (k === "e") move("done", pause);
      else if (k === "l") move("later", pause);
      else if (k === "escape" && (list || aa)) { setList(false); setAa(false); }
      else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [move, busy, mu.open, list, aa, over, pause]);

  const ends = live ? until : pause ? aside?.until ?? null : null;
  const minsLeft = ends ? Math.ceil((Date.parse(ends) - now) / 60_000) : null;
  const clockLine = !mounted ? "" : minsLeft === null || aside ? "" : minsLeft > 0 ? `${minsLeft} min left${inBlock ? " in this block" : ""}` : "";
  const timeUp = mounted && minsLeft !== null && minsLeft <= 0;
  // Away ran out while you were reading: nothing interrupts, the label and the way out just say so.
  const asideOver = mounted && !!aside?.until && !pause && Date.parse(aside.until) <= now;
  const asideLine = !aside ? "" : asideOver ? `${NAME[aside.mode] ?? "Away"} ended ${aside.untilLabel}`
    : pause ? `Focus${mounted && minsLeft && minsLeft > 0 ? ` · ${span(minsLeft)} left` : ""}`
    : `${NAME[aside.mode] ?? "Away"}${aside.untilLabel ? ` · until ${aside.untilLabel}` : ""}`;
  const back = !aside ? "Back to Reading" : asideOver ? "Close" : pause ? (aside.task ? "Back to your task" : "Back to Focus") : `Back to ${NAME[aside.mode] ?? "Away"}`;
  const more15 = () => start(async () => { const f = new FormData(); f.set("minutes", "15"); await keepFocus(f); router.refresh(); });
  const day = new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Los_Angeles" }).replace(",", "");
  const read = tasks.filter((t) => t.done && t.thread !== thread).length + (over === "done" ? 1 : 0);

  const row = (t: T, add = false) => (
    <button key={t.thread} type="button" className={`rd-pr${t.thread === thread && !add ? " on" : ""}${!add && tasks.find((x) => x.thread === t.thread)?.done ? " done" : ""}`} disabled={pending || (t.thread === thread && !over)} onClick={() => open(t.thread, add)}>
      {add ? <i className="rd-plus" aria-hidden>+</i> : <i className="rd-dot" aria-hidden />}
      <b>{t.title}</b><small>{t.thread === thread && !add ? "reading" : t.minutes ? `${t.minutes}m` : ""}</small>
    </button>
  );

  return (
    <main className={`rd${mac ? " mac" : ""}${look.sans ? " sans" : ""}${aside ? ` as-${aside.mode}` : ""}`} style={{ "--rs": `${SIZES[look.size]}px` } as React.CSSProperties} aria-busy={pending || undefined}>
      <div className="rd-prog" ref={bar} aria-hidden />
      <header className="rd-top">
        <button type="button" className="rd-eye rd-where" onClick={() => setList(!list)} aria-expanded={list}>{aside ? <span>{asideLine}</span> : <><span>Reading</span>{tasks.length > 1 && !over ? <><span> · </span>{i + 1} of {tasks.length}</> : null}</>}</button>
        <div className="rd-tr">
          {timeUp && !over ? <span className="rd-up">Time&apos;s up<button type="button" disabled={pending} onClick={more15}>+15 min</button></span> : <span className="rd-left">{clockLine}</span>}
          <ReadMusicLine m={mu} />
          <span className="rd-aaw">
            <button type="button" className="rd-aa" aria-label="Text size and font" aria-expanded={aa} onClick={() => setAa(!aa)}>Aa</button>
            {aa ? (
              <div className="rd-menu">
                <div className="rd-sz"><button type="button" aria-label="Smaller" disabled={!look.size} onClick={() => setL({ ...look, size: look.size - 1 })}>A</button><button type="button" className="big" aria-label="Bigger" disabled={look.size === SIZES.length - 1} onClick={() => setL({ ...look, size: look.size + 1 })}>A</button></div>
                <button type="button" aria-pressed={!look.sans} onClick={() => setL({ ...look, sans: false })}>Serif</button>
                <button type="button" aria-pressed={look.sans} onClick={() => setL({ ...look, sans: true })}>Sans</button>
                {article && original ? <button type="button" onClick={() => { setFull(!full); setAa(false); window.scrollTo(0, 0); }}>{full ? "Clean view" : "The email as sent"}</button> : null}
                <ReadMusicItem m={mu} onOpen={() => setAa(false)} />
              </div>
            ) : null}
          </span>
          <button type="button" className="rd-end" disabled={pending} onClick={end}>{live ? "End" : aside ? back : "Close"}</button>
        </div>
      </header>

      {hasSide ? (
        <div className={`rd-side${list ? " open" : ""}`}>
          <div className="rd-cards">
            {next ? (
              <div className="rd-card">
                <div className="rd-ct"><span>Next</span>{next.minutes ? <b>{next.minutes} min</b> : null}</div>
                <p className="rd-cn">{next.title}</p>
                {next.from ? <p className="rd-cf">{next.from}</p> : null}
                <button type="button" className="rd-cgo" disabled={pending} onClick={() => open(next.thread)}>Read now</button>
              </div>
            ) : null}
            {rest.length || more.length ? (
              <div className="rd-card">
                {rest.length ? <><div className="rd-ct"><span>{live ? "Also in this sitting" : next ? "After that" : "Up next"}</span></div>{rest.map((t) => row(t))}</> : null}
                {more.length ? <><div className="rd-ct"><span>If you want more</span></div>{more.map((t) => row(t, true))}</> : null}
              </div>
            ) : null}
          </div>
          <button type="button" className="rd-edge" aria-label="What's next" aria-expanded={list} onClick={() => setList(!list)}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      ) : null}
      {list ? <div className="rd-scrim" onClick={() => setList(false)} aria-hidden /> : null}

      {over ? (
        <section className="rd-over">
          <h1>That&apos;s everything you picked.</h1>
          <p>{[read ? `${read} read.` : "", minsLeft && minsLeft > 0 ? `${minsLeft} min left if you want more.` : ""].filter(Boolean).join(" ")}</p>
          {more.length ? <div className="rd-ol"><div className="rd-eye">If you want more</div>{more.map((t) => row(t, true))}</div> : null}
          <button type="button" className="rd-pill p" disabled={pending} onClick={end}>{live ? "Stop here" : back}</button>
        </section>
      ) : (
        <>
          <article className="rd-art" ref={art}>
            <div className="rd-eye"><span>{from}</span><span className="rd-day"> · {day}</span></div>
            <h1>{title}</h1>
            <div className="rd-by">{article ? `${article.minutes} min read` : original ? "As it was sent. This one doesn't read well as plain text." : ""}</div>
            {full ? (original ? <EmailFrame html={original} /> : <p className="rd-fail">I couldn&apos;t open this one here.{url ? <> <a href={url} target="_blank" rel="noreferrer">Open it in Gmail</a>.</> : null}</p>)
              : <Body html={article!.html} />}
          </article>
          <footer className="rd-foot">
            <div className="rd-links">
              {webUrl ? <a href={webUrl} target="_blank" rel="noreferrer">Open on the web</a> : url ? <a href={url} target="_blank" rel="noreferrer">Open in Gmail</a> : null}
              <button type="button" onClick={() => start(async () => { const r = await forwardReadAction(thread); if (r.ok) setFwd(r.loop); else say(r.error); })}>Forward</button>
              <button type="button" onClick={() => setNote("")}>Save a note</button>
            </div>
            {note !== null ? (
              <form className="rd-note" onSubmit={(e) => { e.preventDefault(); const v = note.trim(); if (!v) return setNote(null); start(async () => { const r = await noteAction({ text: `${v} (from “${title}”, ${from})`, via: aside && !pause ? "away" : "focus", at: null, line: null }); setNote(null); say(r.ok ? "Saved. It'll be on home when you're back." : "Couldn't save that. Try again."); }); }}>
                <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setNote(null); } }} placeholder="What do you want to remember?" aria-label="Note" />
                <button type="submit" className="rd-pill s" disabled={pending}>Save</button>
              </form>
            ) : null}
            {sender ? (
              <MoreFrom who={{ sender, name: from }} thread={thread} adds={adds} fixed={live} onAll={() => setAll(true)}
                always={isAlways ? null : () => start(async () => { const r = await alwaysAction(sender, from, null, true); if (r.ok) { setAlways(true); say(`Every issue from ${from} comes here now`); } else say(r.error); })} />
            ) : null}
            {pause ? (
              <div className="rd-next">
                <div className="rd-eye">{aside!.task ? "You were working on" : "Back to"}</div><h2>{aside!.task ?? "Your focus"}</h2>{mounted && minsLeft && minsLeft > 0 ? <p>{span(minsLeft)} left in this focus</p> : null}
                <div className="rd-na"><button type="button" className="rd-pill p" disabled={pending} onClick={() => move("done", true)}>Back to it</button>{next ? <button type="button" className="rd-pill" disabled={pending} title={next.title} onClick={() => move("done")}>Read another{next.minutes ? ` · ${next.minutes} min` : ""}</button> : null}</div>
              </div>
            ) : <div className="rd-next">
              {next ? (
                <><div className="rd-eye">Next{next.minutes ? ` · ${next.minutes} min` : ""}</div><h2>{next.title}</h2><p>{next.from}</p></>
              ) : <><div className="rd-eye">Last one</div><h2>{others ? "Back to the rest of your focus" : "That's everything you picked"}</h2></>}
              <div className="rd-na"><button type="button" className="rd-pill p" disabled={pending} onClick={() => move("done")}>{next ? "Read it" : others ? "Done, back to Focus" : "Done"}</button><button type="button" className="rd-pill" disabled={pending} onClick={() => move("done", true)}>{aside ? back : "Stop here"}</button></div>
            </div>}
          </footer>
          <div className="rd-fade" aria-hidden />
          <div className="rd-bot">
            <button type="button" className="rd-pill" disabled={pending} onClick={() => move("done", pause)}>{next && !pause ? "Done, next one" : "Done"} <kbd>E</kbd></button>
            <button type="button" className="rd-pill" disabled={pending} onClick={() => move("later", pause)}><span className="w">Keep for later</span><span className="n">Later</span> <kbd>L</kbd></button>
          </div>
        </>
      )}
      {fwd ? <ItemPanel onClose={() => setFwd(null)} eyebrow="Forward" title={title} footer={<MailComposer loopId={fwd} forward draft={null} canWrite={false} onClose={() => setFwd(null)} onSent={(m) => { setFwd(null); say(m); }} />} /> : null}
      {all ? (
        <ItemPanel onClose={() => setAll(false)} eyebrow="Newsletter" title={from} lede={pace} label={`Issues from ${from}`}>
          <SenderIssues who={{ sender, name: from }} adds={adds} look="panel" fixed={live} onPace={setPace} onAlways={setAlways} />
        </ItemPanel>
      ) : null}
      {adds.toast}
      {toast ? <div className="toast rd-toast" role="status">{toast}</div> : null}
    </main>
  );
}

/** A few more from whoever wrote this one. Looked up as you get near the end, so it never slows down opening one. */
function MoreFrom({ who, thread, adds, fixed, onAll, always }: { who: Who; thread: string; adds: Adds; fixed: boolean; onAll: () => void; always: (() => void) | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!box.current || near) return;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setNear(true); }, { rootMargin: "900px 0px" });
    o.observe(box.current);
    return () => o.disconnect();
  }, [near]);
  const { data } = useMore<{ items: Issue[] }>(near ? `from=${encodeURIComponent(who.sender)}&n=4` : null);
  const items = (data?.items ?? []).filter((i) => i.thread !== thread).slice(0, 3);
  return (
    <div className="rd-more" ref={box}>
      <div className="rd-mh"><h2>More from {who.name}</h2><button type="button" className="rd-mb" onClick={onAll}>All issues ›</button></div>
      <ul>{items.map((i) => (
        <li key={i.thread} className="rm-p">
          <span className="rm-pt"><IssueLink i={i} adds={adds} className="rm-l"><b>{i.title}</b></IssueLink><span>{[dayOf(i.at), i.minutes ? `${i.minutes} min` : null, i.state === "done" ? "Read" : null].filter(Boolean).join(" · ")}</span></span>
          <AddButton i={i} adds={adds} pill fixed={fixed} />
        </li>
      ))}</ul>
      {always ? <button type="button" className="rd-mb a" onClick={always}>Always add new issues from {who.name}</button> : null}
    </div>
  );
}
