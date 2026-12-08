"use client";

import { useEffect, useRef } from "react";

/** The photo behind each mode (the originals Kevin liked), plus the tint of the mist that drifts over it. */
export const SCENE: Record<string, { photo: string; mist: string; strength: number }> = {
  focus: { photo: "https://images.unsplash.com/photo-1448375240586-882707db888b?w=1920&q=80", mist: "214,224,220", strength: 1 },
  away: { photo: "https://images.unsplash.com/photo-1507400492013-162706c8c05e?w=1920&q=80", mist: "170,185,210", strength: 0.7 },
  offline: { photo: "https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1920&q=80", mist: "190,200,220", strength: 0.7 },
  vacation: { photo: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1920&q=80", mist: "255,236,215", strength: 0.55 },
};

type Puff = { x: number; y: number; r: number; v: number; a: number };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * The mode's photo with a slow mist drifting across it. The photo keeps its gentle zoom (CSS);
 * the mist is a transparent canvas on top, capped at 20 fps, paused when the tab is hidden,
 * and not drawn at all when the device asks for reduced motion.
 */
export function Scene({ mode }: { mode: string }) {
  const s = SCENE[mode] ?? SCENE.focus;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const x: CanvasRenderingContext2D = ctx;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let W = 0, H = 0, raf = 0, last = 0;
    const t0 = performance.now();
    // Mist sits low, like it hangs between the trees; a couple of faint puffs higher up.
    const puffs: Puff[] = Array.from({ length: 10 }, (_, i) => ({
      x: rnd(-0.3, 1.3), y: i < 7 ? rnd(0.55, 0.95) : rnd(0.2, 0.45), r: rnd(0.3, 0.6),
      v: rnd(0.003, 0.008) * (i % 3 ? 1 : -1), a: rnd(0.06, 0.13) * s.strength,
    }));
    const size = () => {
      const d = Math.min(window.devicePixelRatio || 1, 1.5);
      W = c.clientWidth; H = c.clientHeight;
      c.width = W * d; c.height = H * d;
      x.setTransform(d, 0, 0, d, 0, 0);
    };
    const draw = (t: number) => {
      x.clearRect(0, 0, W, H);
      if (still.matches) return;
      for (const p of puffs) {
        const px = ((((p.x + p.v * t) % 1.6) + 1.6) % 1.6 - 0.3) * W, py = (p.y + Math.sin(t / 40 + p.x * 6) * 0.015) * H;
        const g = x.createRadialGradient(px, py, 0, px, py, p.r * W);
        g.addColorStop(0, `rgba(${s.mist},${p.a})`); g.addColorStop(1, `rgba(${s.mist},0)`);
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      }
    };
    const loop = (n: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || n - last < 50) return;
      last = n; draw((n - t0) / 1000);
    };
    size();
    raf = requestAnimationFrame(loop);
    window.addEventListener("resize", size);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", size); };
  }, [s]);
  return (
    <>
      <div className="g-bg" style={{ backgroundImage: `url('${s.photo}')` }} />
      <canvas ref={ref} className="g-scene" aria-hidden />
    </>
  );
}
