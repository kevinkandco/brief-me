/** Small motion helpers shared by client components (see motion.css for the vocabulary). */

export const reducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const leaving = new Set<string>();
/** True while a row is folding away (so a second tap doesn't act twice). */
export const isLeaving = (id: string) => leaving.has(id);

/**
 * Fold a list row away after it's been handled: the row shows its done state for a beat (the check fills,
 * via the `leaving` class), slides a few px and fades, then its height closes so the list below moves up
 * instead of jumping. Calls `then` once, when it's gone (right away under reduced motion, or if the row
 * isn't on screen). Calling it again for the same row while it's leaving does nothing.
 */
export function foldAway(id: string, then: () => void, opts: { sent?: boolean } = {}) {
  if (leaving.has(id)) return;
  const el = typeof document !== "undefined" ? document.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) : null;
  if (!el || reducedMotion() || typeof el.animate !== "function") { then(); return; }
  leaving.add(id);
  el.classList.add("leaving");
  if (opts.sent) el.classList.add("sent");
  const h = el.getBoundingClientRect().height;
  const cs = getComputedStyle(el);
  el.style.overflow = "hidden";
  const a = el.animate(
    [
      { opacity: 1, transform: "none", height: `${h}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, borderBottomWidth: cs.borderBottomWidth, offset: 0 },
      { opacity: 0, transform: "translateX(10px)", height: `${h}px`, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom, borderBottomWidth: cs.borderBottomWidth, offset: 0.45 },
      { opacity: 0, transform: "translateX(10px)", height: "0px", paddingTop: "0px", paddingBottom: "0px", borderBottomWidth: "0px", offset: 1 },
    ],
    { duration: 420, delay: 160, easing: "cubic-bezier(.65,0,.35,1)", fill: "forwards" },
  );
  let done = false;
  const finish = () => { if (done) return; done = true; leaving.delete(id); then(); };
  a.onfinish = finish;
  a.oncancel = finish;
  // Never leave a handled row stuck on screen if the animation is throttled (background tab).
  window.setTimeout(finish, 900);
}
