import type { GoalTone, Ring } from "@/lib/goalline";
import "./goaltag.css";

/** A goal's picture (lib/goalline PICS). One look for a goal everywhere: on its ring, its tasks and its menus. */
const PATH: Record<string, string> = {
  pen: "M4 20l1-4.500L16 4.500l3.5 3.500L8.5 19zM13.5 7l3.5 3.5",
  compass: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM15.8 8.200l-2.2 5.4-5.4 2.2 2.2-5.400z",
  racket: "M18.8 5.200c2.2 2.2 1.8 6-.8 8.600s-6.4 3-8.6.8-1.8-6 .8-8.6 6.4-3 8.6-.8zM9.4 14.600L4 20M12.6 6l5.4 5.400M9.6 9l5.4 5.4",
  weights: "M3 10v4M6 6.500v11M18 6.500v11M21 10v4M6 12h12",
  book: "M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14",
  moon: "M20 14.500A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.500z",
  run: "M16.2 4.600a1.7 1.7 0 1 1-3.4 0 1.7 1.7 0 0 1 3.4 0zM6.5 10.500l3.2-2.7 3.8 1-2.7 4.7 3.7 2.8-1 4.700M13.5 9.200l2.2 2.600h3.300M9.8 15l-1.6 3.200H4.5",
  money: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 6.500v11M14.8 9c-.4-1-1.5-1.5-2.8-1.5-1.6 0-2.8.8-2.8 2.2 0 3.2 5.7 1.4 5.7 4.6 0 1.4-1.3 2.2-2.9 2.2-1.5 0-2.6-.6-3-1.7",
  people: "M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM2.5 20c.5-3.6 3-5.5 6.5-5.500s6 1.9 6.5 5.500M15.5 4.900a3.5 3.5 0 0 1 0 6.200M18 15c2 .8 3.2 2.5 3.5 5",
  rocket: "M9 15l-3-3c1.5-5.5 5.5-8.5 13-8.5 0 7.5-3 11.5-8.5 13zM9.5 9.500L5 10l-2 3 3.5.5M14.5 14.500L14 19l-3 2-.5-3.500M5 16.500c-1.5 1-2 4-2 4s3-.5 4-2M15.5 9.500a1 1 0 1 1-2 0 1 1 0 0 1 2 0z",
  home: "M3 11l9-7 9 7M5 10v10h14V10",
  chat: "M4 5h16v11h-8l-5 4v-4H4zM8 9h8M8 12h5",
  leaf: "M5 19c0-9 5-14 15-14 0 10-5 14.5-12 14-1 0-2-.3-3-1M4 21c2-5 5-8 10-10",
  music: "M9 18V6l11-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM20 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z",
  plane: "M10 14L3 11.500l1.5-1.5 7 .5L16 6c1.3-1.3 3-1.8 3.8-1.2.6.8.1 2.5-1.2 3.800L14 13.200l.5 7L13 21.500z",
  brush: "M20 4c-4 1.5-8 5-10 9l2 2c4-2 7-6.5 8-11zM9 14c-2.5-.3-4 1.2-4 3 0 1.2-.7 2-2 2.5 3.5 1.5 8 .5 8-3.500z",
  learn: "M12 5l10 4.500L12 14 2 9.500zM6 11.500V16c1.5 1.7 3.5 2.5 6 2.500s4.5-.8 6-2.500v-4.500M22 9.500V15",
  flag: "M5 21V4M5 4.500c5-2.5 8 2.5 14 0v9c-6 2.5-9-2.5-14 0",
};
export const GoalIcon = ({ icon, size = 16, width = 1.8 }: { icon?: string | null; size?: number; width?: number }) => (
  <svg className="gi" width={size} height={size} viewBox="0 0 24 24" aria-hidden><path d={PATH[icon ?? "flag"] ?? PATH.flag} fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" /></svg>
);
/** The picture in the goal's color: teal, orange when it's been quiet two days. Dashed while it's only my guess. */
export const GoalPic = ({ icon, tone = "even", guess, size = 14 }: { icon?: string | null; tone?: GoalTone | string; guess?: boolean; size?: number }) => (
  <i className={`gpic ${tone}${guess ? " guess" : ""}`} aria-hidden><GoalIcon icon={icon} size={size} /></i>
);
/** Picture + name, for a row on any screen. */
export function GoalMark({ name, icon, tone = "even", guess, className = "" }: { name: string; icon?: string | null; tone?: GoalTone | string; guess?: boolean; className?: string }) {
  return <span className={`gq-tag ${className}`} title={guess ? `My guess: ${name}` : undefined}><GoalPic icon={icon} tone={tone} guess={guess} size={guess ? 12 : 14} /><span>{name}</span></span>;
}

const at = (c: number, r: number, t: number) => { const z = ((t - 90) * Math.PI) / 180; return `${(c + r * Math.cos(z)).toFixed(2)} ${(c + r * Math.sin(z)).toFixed(2)}`; };
const arc = (c: number, r: number, a: number, b: number) => `M${at(c, r, a)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${at(c, r, b)}`;
/** The goal's picture in a ring cut into this week's parts. Past 12 parts it's one ring that fills. */
export function GoalRing({ icon, ring, size = 48, width = 3, pic = 20, tone, still }: { icon?: string | null; ring: Ring; size?: number; width?: number; pic?: number; tone?: GoalTone | string; still?: boolean }) {
  const n = Math.max(1, ring.n), d = Math.min(ring.d, n), c = size / 2, r = c - width / 2 - 0.5, gap = ((width + 4) / r) * 57.3, k = 360 / n;
  const parts = n === 1 || n > 12 ? [] : Array.from({ length: n }, (_, j) => arc(c, r, j * k + gap / 2, (j + 1) * k - gap / 2));
  return (
    <span className={`gr ${tone ?? ""}${d >= n ? " full" : ""}${still ? " still" : ""}`} style={{ width: size, height: size }} role="img" aria-label={`${d} of ${n}${ring.unit ? ` ${ring.unit}` : ""} this week`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        {parts.length ? parts.map((p, j) => <path key={j} d={p} className={j < d ? "on" : ""} strokeWidth={width} />)
          : <><circle cx={c} cy={c} r={r} strokeWidth={width} /><circle cx={c} cy={c} r={r} strokeWidth={width} className={d ? "on" : "none"} pathLength={1} strokeDasharray={`${d / n} 1`} transform={`rotate(-90 ${c} ${c})`} /></>}
      </svg>
      <GoalIcon icon={icon} size={pic} width={1.7} />
    </span>
  );
}
