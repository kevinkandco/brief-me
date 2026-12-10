"use client";
import { useEffect, useRef, type ReactNode } from "react";
import "./itempanel.css";

/**
 * The shared item panel (Paper "Item opens in a right panel (Dec 10)", PaZ). Tapping a row opens the item here
 * instead of unfolding it in place. Desktop: docked on the right (560px), no scrim, so the list stays live and a
 * tap on another row just swaps what's shown. Phones: a tall bottom sheet over a scrim.
 *
 * While open, <body> gets the class "has-ipanel" so pages can make room (the brief shifts left; the left rail
 * folds to its closed width under 1440px).
 *
 * Keys: Esc closes; ↑/↓ (or k/j) step through the list when nothing is being typed in.
 */
export type PanelNav = { pos: number; total: number; prev?: () => void; next?: () => void; label?: string };

export function ItemPanel({
  onClose, eyebrow, tone, title, lede, nav, openHref, openLabel, footer, children, label,
}: {
  onClose: () => void;
  /** Mono line above the title, e.g. "Needs you · before 4:00". */
  eyebrow?: ReactNode;
  /** Eyebrow color: "now" (orange), "green", or default (muted). */
  tone?: "now" | "green";
  title: ReactNode;
  /** One or two plain sentences on why it matters. */
  lede?: ReactNode;
  nav?: PanelNav;
  /** Escape hatch to the source; the panel should already show everything needed. */
  openHref?: string | null;
  openLabel?: string;
  /** Sticky action bar at the bottom: one primary button, then quiet ones. */
  footer?: ReactNode;
  children?: ReactNode;
  /** Accessible name for the dialog. */
  label?: string;
}) {
  useEffect(() => {
    document.body.classList.add("has-ipanel");
    const typing = () => {
      const a = document.activeElement as HTMLElement | null;
      return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (!document.querySelector(".tri-pop")) { e.preventDefault(); onClose(); } return; }
      if (typing() || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === "ArrowDown" || e.key === "j") && nav?.next) { e.preventDefault(); nav.next(); }
      else if ((e.key === "ArrowUp" || e.key === "k") && nav?.prev) { e.preventDefault(); nav.prev(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.classList.remove("has-ipanel"); };
  }, [onClose, nav]);

  return (
    <div className="ip-root">
      <div className="ip-scrim" onClick={onClose} aria-hidden />
      <aside className="ip" role="dialog" aria-label={label ?? (typeof title === "string" ? title : "Item")}>
        <div className="ip-bar">
          <span className="ip-grab" aria-hidden />
          <div className="ip-nav">
            {nav ? (
              <>
                <button type="button" className="ip-ic" aria-label="Previous" disabled={!nav.prev} onClick={nav.prev}>‹</button>
                <span className="ip-pos">{nav.label ? `${nav.label} · ` : ""}{nav.pos} of {nav.total}</span>
                <button type="button" className="ip-ic" aria-label="Next" disabled={!nav.next} onClick={nav.next}>›</button>
              </>
            ) : null}
          </div>
          <div className="ip-right">
            {openHref ? <a className="ip-open" href={openHref} target="_blank" rel="noreferrer">{openLabel ?? "Open"} ↗</a> : null}
            <button type="button" className="ip-ic ip-x" aria-label="Close" onClick={onClose}>✕</button>
          </div>
        </div>
        <div className="ip-body">
          <header className="ip-head">
            {eyebrow ? <p className={`ip-eye${tone ? ` ${tone}` : ""}`}>{eyebrow}</p> : null}
            <h2 className="ip-title">{title}</h2>
            {lede ? <p className="ip-lede">{lede}</p> : null}
          </header>
          {children}
        </div>
        {footer ? <div className="ip-foot">{footer}</div> : null}
      </aside>
    </div>
  );
}

/** A labelled block inside the panel ("My draft", "The email", "Connected"). */
export function PanelSection({ label, aside, rule = false, children }: { label: ReactNode; aside?: ReactNode; rule?: boolean; children: ReactNode }) {
  return (
    <section className={`ip-sec${rule ? " rule" : ""}`}>
      <div className="ip-sec-h"><span>{label}</span>{aside ? <span className="ip-sec-a">{aside}</span> : null}</div>
      {children}
    </section>
  );
}

/** "You did / Needs you / Then" style facts, mono labels in a fixed lane. */
export function PanelFacts({ rows }: { rows: [label: string, value: ReactNode, strong?: boolean][] }) {
  const shown = rows.filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (!shown.length) return null;
  return (
    <dl className="ip-facts">
      {shown.map(([l, v, s]) => (
        <div key={l}><dt>{l}</dt><dd className={s ? "strong" : undefined}>{v}</dd></div>
      ))}
    </dl>
  );
}

/** An email shown as it was sent (HTML in a locked-down frame: no scripts, links open in a new tab). */
export function EmailFrame({ html, text }: { html?: string | null; text?: string | null }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    // Size the frame to the email so the panel scrolls, not the frame.
    const fit = () => {
      try { const d = f.contentDocument; const h = d?.body ? Math.max(d.body.scrollHeight, d.documentElement.scrollHeight) : 0; if (h) f.style.height = `${Math.min(h + 4, 2400)}px`; } catch { /* keep default height */ }
    };
    f.addEventListener("load", fit);
    const t1 = setTimeout(fit, 60), t2 = setTimeout(fit, 800);
    return () => { f.removeEventListener("load", fit); clearTimeout(t1); clearTimeout(t2); };
  }, [html]);
  if (!html) return <div className="ip-mail-t">{text || "(No text in this email.)"}</div>;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>html,body{margin:0;padding:0;background:#F7F7F5;color:#1A1A1A;font:14px/1.55 -apple-system,BlinkMacSystemFont,Inter,system-ui,sans-serif;overflow-wrap:anywhere}body{padding:2px 0}img{max-width:100%;height:auto}table{max-width:100%!important}a{color:#2F6FB0}blockquote,.gmail_quote{display:none}</style></head><body>${html}</body></html>`;
  return <iframe ref={ref} className="ip-mail-f" title="Email" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" srcDoc={doc} />;
}
