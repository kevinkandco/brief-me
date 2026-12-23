"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Every dropdown menu (.tri-pop) works the same way (Kevin, Dec 23): ↑↓ move through it, Home and End jump, ↵ picks,
 * Esc closes, and so does a click anywhere else, including inside an email. A menu's own button needs
 * aria-haspopup="menu" and aria-expanded, so pressing it again closes the menu instead of closing and reopening it.
 */

const DATE = /^(date|datetime-local|time)$/;

/** One stop per line. "In [2] hours" is a single stop on its number, where ←→ change it. */
const stopsIn = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('[role^="menuitem"], input:not([type=hidden])'))
  .filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null && !(x.tagName === "BUTTON" && x.closest(".tri-in")));

export function useMenu<T extends HTMLElement>(onClose: () => void, { scroll = false }: { /** Bring it into view when it opens. */ scroll?: boolean } = {}) {
  const ref = useRef<T>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = document.activeElement as HTMLElement | null;
    stopsIn(el)[0]?.focus({ preventScroll: true });
    if (scroll) el.scrollIntoView({ block: "nearest", behavior: "smooth" });

    // On the document and before anything else, so the page's own arrow keys and Esc rest while a menu is open.
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        if (from && from !== document.body && from.isConnected) from.focus({ preventScroll: true });
        close.current();
        return;
      }
      const at = document.activeElement as HTMLElement | null;
      const input = at instanceof HTMLInputElement && el.contains(at) ? at : null;
      if (input && DATE.test(input.type)) return; // in a date, the arrows change the date
      const jump = e.key === "Home" || e.key === "End";
      if (!jump && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (jump && input) return; // Home and End move the cursor
      const stops = stopsIn(el);
      if (!stops.length) return;
      e.preventDefault(); e.stopPropagation();
      const i = stops.findIndex((s) => s === at || (!!at && !!s.closest(".tri-in")?.contains(at)));
      const next = e.key === "Home" ? 0 : e.key === "End" ? stops.length - 1
        : e.key === "ArrowDown" ? (i + 1) % stops.length : (i <= 0 ? stops.length : i) - 1;
      const to = stops[next];
      to.focus({ preventScroll: true });
      to.scrollIntoView({ block: "nearest" });
      if (to instanceof HTMLInputElement && !DATE.test(to.type)) to.select();
    };

    const outside = (t: EventTarget | null) => t instanceof Element && !el.contains(t) && !t.closest('[aria-haspopup="menu"][aria-expanded="true"]');
    // It closes on the click, not the press: closing can shift the page, and then a click on another button would miss it.
    // Phones may not send a click for plain text, so there a tap counts too. A scroll cancels the pointer, so it doesn't.
    let pressed = false;
    let x = 0, y = 0;
    let tap = 0;
    const down = (e: PointerEvent) => { pressed = outside(e.target); x = e.clientX; y = e.clientY; };
    const up = (e: PointerEvent) => { if (pressed && e.pointerType !== "mouse" && Math.hypot(e.clientX - x, e.clientY - y) < 10) tap = window.setTimeout(() => close.current(), 80); };
    const cancel = () => { pressed = false; };
    const click = (e: MouseEvent) => { if (pressed && outside(e.target)) { window.clearTimeout(tap); close.current(); } pressed = false; };
    // A click inside an email's frame never reaches this page, but the page loses focus to it.
    const blur = () => { window.setTimeout(() => { if (el.isConnected && document.activeElement?.tagName === "IFRAME") close.current(); }, 0); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("click", click, true);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("click", click, true);
      window.clearTimeout(tap);
      window.removeEventListener("blur", blur);
    };
  }, [scroll]);
  return ref;
}

export function PopMenu({ className, label, scroll, busy, onClose, children }: { /** Added to "tri-pop". */ className?: string; label?: string; scroll?: boolean; busy?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useMenu<HTMLDivElement>(onClose, { scroll });
  return <div className={`tri-pop${className ? ` ${className}` : ""}`} ref={ref} role="menu" aria-label={label} aria-busy={busy}>{children}</div>;
}
