"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { pinRail } from "./actions/blocks";
import { Icon, Logo, type IconName } from "./icons";

export type RailTab = "home" | "needs" | "waiting" | "calendar" | "reading" | "know" | "settings" | null;
export type RailCounts = { needs?: number | null; waiting?: number | null; next?: string | null };

const TOP: { tab: RailTab; href: string; label: string; icon: IconName; count?: keyof RailCounts }[] = [
  { tab: "home", href: "/", label: "Home", icon: "home" },
  { tab: "needs", href: "/needs", label: "Needs you", icon: "inbox", count: "needs" },
  { tab: "waiting", href: "/waiting", label: "Waiting on others", icon: "hourglass", count: "waiting" },
  { tab: "calendar", href: "/calendar", label: "Calendar", icon: "calendar", count: "next" },
  // No count on purpose: nothing in Reading needs you.
  { tab: "reading", href: "/read", label: "Reading", icon: "book" },
];
const BOTTOM: { tab: RailTab; href: string; label: string; icon: IconName }[] = [
  { tab: "know", href: "/settings#rules", label: "What I know", icon: "know" },
  { tab: "settings", href: "/settings", label: "Settings", icon: "settings" },
];

/**
 * The left nav (Paper "Simpler home + left nav", Dec 10), after Lovable's rail: 60px of icons, opens on
 * hover, pin to keep it open. In Focus / Away it folds to a thin sliver. Under 1440px it folds back to icons
 * while an item panel is open (body.has-ipanel), and comes back when the panel closes. On a phone the ≡
 * button in the top bar opens the same nav as a sheet.
 */
export function Rail({ on, counts, pinned: pinned0, quiet }: { on: RailTab; counts?: RailCounts; pinned: boolean; quiet: boolean }) {
  const [pinned, setPinned] = useState(pinned0);
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    document.body.classList.add("has-rail");
    return () => document.body.classList.remove("has-rail");
  }, []);
  useEffect(() => {
    document.body.classList.toggle("rail-pinned", pinned && !quiet);
  }, [pinned, quiet]);
  useEffect(() => {
    if (!sheet) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [sheet]);

  const item = (t: (typeof TOP)[number] | (typeof BOTTOM)[number]) => {
    const c = "count" in t && t.count ? counts?.[t.count] : null;
    return (
      <Link key={t.href} href={t.href} className={`rl-i${on === t.tab ? " on" : ""}`} title={t.label} onClick={() => setSheet(false)}>
        <Icon name={t.icon} size={17} />
        <span className="rl-l">{t.label}</span>
        {c !== null && c !== undefined && c !== 0 ? <span className={`rl-n${typeof c === "string" ? " s" : ""}`}>{typeof c === "string" ? `next ${c}` : c}</span> : null}
      </Link>
    );
  };
  const list = (
    <>
      <div className="rl-top">{TOP.map(item)}</div>
      <div className="rl-bot">{BOTTOM.map(item)}</div>
    </>
  );

  return (
    <>
      <button type="button" className="rl-burger" aria-label="Open menu" onClick={() => setSheet(true)}><Icon name="menu" size={18} /></button>
      <aside className={`rail${pinned && !quiet ? " pinned" : ""}${quiet ? " quiet" : ""}`} aria-label="Main">
        <div className="rl-head">
          <Link href="/" className="rl-brand" title="Brief Me"><Logo /><span className="rl-l">Brief Me</span></Link>
          <button type="button" className="rl-pin" aria-pressed={pinned} title={pinned ? "Let it fold back" : "Keep it open"}
            onClick={() => { const v = !pinned; setPinned(v); pinRail(v).catch(() => null); }}>
            <Icon name="pin" size={13} /><span className="rl-l">{pinned ? "Unpin" : "Pin"}</span>
          </button>
        </div>
        {list}
      </aside>
      {sheet ? (
        <div className="rl-scrim" role="dialog" aria-modal="true" aria-label="Menu" onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
          <div className="rl-sheet">
            <button type="button" className="rl-x" aria-label="Close menu" onClick={() => setSheet(false)}><Icon name="x" size={16} /></button>
            {list}
          </div>
        </div>
      ) : null}
    </>
  );
}
