"use client";

import { useEffect, useRef } from "react";

export type SceneId = "fog" | "clouds" | "rain" | "sea";

/** Which calm scene goes behind a mode, by mode and local hour. */
export function sceneFor(mode: string, hour: number): SceneId {
  const night = hour >= 18 || hour < 6;
  if (mode === "vacation") return "sea";
  if (mode === "focus") return night ? "clouds" : "fog";
  return night ? "clouds" : "rain";
}

type Star = { x: number; y: number; r: number; p: number; s: number };
type Drop = { x: number; y: number; l: number; v: number; a: number };
type Blob = { x: number; y: number; r: number; v: number; a: number };
type Tree = { x: number; h: number; w: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * A slow, drawn scene behind the guard: drifting fog, night clouds, fine rain or a shimmering sea.
 * Drawn on a canvas (no video download), capped at 30 fps, paused when the tab is hidden,
 * and held still when the device asks for reduced motion.
 */
export function Scene({ id }: { id: SceneId }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const x: CanvasRenderingContext2D = ctx;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let W = 0, H = 0, raf = 0, last = 0;
    const t0 = performance.now();
    let stars: Star[] = [], drops: Drop[] = [], blobs: Blob[] = [], trees: Tree[][] = [], layers: HTMLCanvasElement[] = [];
    const dpr = () => Math.min(window.devicePixelRatio || 1, 1.5);

    const pre = (l: number) => {
      const o = document.createElement("canvas"), d = dpr();
      o.width = W * d; o.height = H * d;
      const g = o.getContext("2d")!;
      g.setTransform(d, 0, 0, d, 0, 0);
      const ground = H * [0.8, 0.86, 0.95][l];
      const hill = (X: number) => ground + Math.sin(X / 180 + l * 2) * H * 0.02;
      g.filter = ["blur(2.5px)", "blur(1px)", "none"][l];
      g.fillStyle = ["#2c3f3b", "#1a2825", "#0a1110"][l];
      g.beginPath(); g.moveTo(0, H);
      for (let X = 0; X <= W; X += 20) g.lineTo(X, hill(X));
      g.lineTo(W, H); g.fill();
      for (const tr of trees[l]) {
        const th = H * tr.h, base = hill(tr.x), w = th * tr.w * 2.2;
        g.fillRect(tr.x - w * 0.04, base - th * 0.15, w * 0.08, th * 0.2);
        for (let k = 0; k < 6; k++) {
          const ty = base - th * 0.12 - k * th * 0.15, tw = (w * (1 - k * 0.15)) / 2;
          g.beginPath(); g.moveTo(tr.x, ty - th * 0.3); g.lineTo(tr.x - tw, ty);
          g.quadraticCurveTo(tr.x, ty - th * 0.04, tr.x + tw, ty); g.closePath(); g.fill();
        }
      }
      return o;
    };

    const seed = () => {
      stars = Array.from({ length: Math.round((W * H) / 5000) }, () => ({ x: rnd(0, W), y: rnd(0, H * 0.7), r: rnd(0.3, 1.2), p: rnd(0, 6.28), s: rnd(0.2, 0.6) }));
      drops = Array.from({ length: Math.round((W * H) / 9000) }, () => ({ x: rnd(-100, W + 100), y: rnd(-H, H), l: rnd(10, 26), v: rnd(90, 150), a: rnd(0.05, 0.18) }));
      blobs = Array.from({ length: 9 }, (_, i) => ({ x: rnd(-0.3, 1.3), y: rnd(0.35, 0.85), r: rnd(0.35, 0.7), v: rnd(0.004, 0.01) * (i % 2 ? 1 : -1) * 0.7, a: rnd(0.05, 0.12) }));
      if (id === "fog") {
        trees = [0, 1, 2].map((l) => {
          const gap = [26, 44, 80][l], o: Tree[] = [];
          for (let X = -40; X < W + 40; X += gap * rnd(0.6, 1.4)) o.push({ x: X, h: rnd(0.18, 0.34) * [0.8, 1.1, 1.6][l], w: rnd(0.16, 0.22) });
          return o;
        });
        layers = [0, 1, 2].map(pre);
      }
    };

    const size = () => {
      const d = dpr();
      W = c.clientWidth; H = c.clientHeight;
      c.width = W * d; c.height = H * d;
      x.setTransform(d, 0, 0, d, 0, 0);
      seed();
      draw((performance.now() - t0) / 1000);
    };

    const grad = (stops: [number, string][]) => {
      const g = x.createLinearGradient(0, 0, 0, H);
      for (const [o, col] of stops) g.addColorStop(o, col);
      x.fillStyle = g; x.fillRect(0, 0, W, H);
    };
    const fog = (t: number, col: string, mul: number, yScale = 1) => {
      for (const b of blobs) {
        const px = (((b.x + b.v * t) % 1.6) + 1.6) % 1.6 - 0.3, py = b.y * yScale;
        const g = x.createRadialGradient(px * W, py * H, 0, px * W, py * H, b.r * W);
        g.addColorStop(0, `rgba(${col},${b.a * mul})`); g.addColorStop(1, `rgba(${col},0)`);
        x.fillStyle = g; x.fillRect(0, 0, W, H);
      }
    };

    function draw(time: number) {
      const t = still.matches ? 12 : time;
      if (!W || !H) return;
      if (id === "fog") {
        grad([[0, "#4d5f5a"], [0.5, "#5f716b"], [1, "#26332f"]]);
        x.drawImage(layers[0], 0, 0, W, H); fog(t, "215,225,220", 1.6);
        x.drawImage(layers[1], 0, 0, W, H); fog(t * 1.4 + 40, "200,212,206", 1.1);
        x.drawImage(layers[2], 0, 0, W, H); fog(t * 0.7 + 90, "190,200,196", 0.5);
      } else if (id === "clouds") {
        grad([[0, "#070b16"], [0.6, "#101a2c"], [1, "#162236"]]);
        x.fillStyle = "#fff";
        for (const s of stars) { x.globalAlpha = 0.35 + 0.35 * Math.sin(s.p + t * s.s); x.beginPath(); x.arc(s.x, s.y, s.r, 0, 6.28); x.fill(); }
        x.globalAlpha = 1;
        for (const b of blobs) b.a = 0.3;
        fog(t * 0.8, "78,92,124", 1, 0.6);
        const mx = W * 0.72, my = H * 0.22, mg = x.createRadialGradient(mx, my, 0, mx, my, H * 0.35);
        mg.addColorStop(0, "rgba(255,240,210,.3)"); mg.addColorStop(0.08, "rgba(255,240,210,.1)"); mg.addColorStop(1, "rgba(255,240,210,0)");
        x.fillStyle = mg; x.fillRect(0, 0, W, H);
        x.fillStyle = "#f6eed8"; x.beginPath(); x.arc(mx, my, Math.min(W, H) * 0.03, 0, 6.28); x.fill();
      } else if (id === "rain") {
        grad([[0, "#0e1620"], [0.6, "#17222e"], [1, "#0b1118"]]);
        fog(t * 0.5, "120,140,160", 0.8);
        x.lineCap = "round"; x.lineWidth = 1;
        for (const d of drops) {
          const y = (((d.y + d.v * t) % (H + 200)) + H + 200) % (H + 200) - 100, xx = d.x - y * 0.08;
          x.strokeStyle = `rgba(200,215,235,${d.a})`;
          x.beginPath(); x.moveTo(xx, y); x.lineTo(xx - d.l * 0.08, y + d.l); x.stroke();
        }
      } else {
        const hz = H * 0.58;
        grad([[0, "#1a1830"], [0.35, "#4b3550"], [0.56, "#c07a5c"], [0.585, "#e6a273"], [0.6, "#3a3048"], [1, "#141526"]]);
        const sg = x.createRadialGradient(W * 0.5, hz, 0, W * 0.5, hz, W * 0.5);
        sg.addColorStop(0, "rgba(255,190,140,.35)"); sg.addColorStop(1, "rgba(255,190,140,0)");
        x.fillStyle = sg; x.fillRect(0, 0, W, H);
        for (let i = 0; i < 70; i++) {
          const k = i / 70, y = hz + 4 + Math.pow(k, 1.6) * (H - hz);
          const half = (30 + k * W * 0.35) * (0.6 + 0.4 * Math.sin(i * 1.7 + t * 0.35)), cx = W * 0.5 + Math.sin(i * 2.3 + t * 0.12) * k * 40;
          x.strokeStyle = `rgba(255,200,160,${(0.34 - 0.26 * k) * (0.5 + 0.5 * Math.sin(i * 3.1 + t * 0.6))})`;
          x.lineWidth = 1 + k * 1.5; x.beginPath(); x.moveTo(cx - half, y); x.lineTo(cx + half, y); x.stroke();
        }
      }
    }

    const loop = (n: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || still.matches || n - last < 33) return;
      last = n; draw((n - t0) / 1000);
    };
    const onMotion = () => draw((performance.now() - t0) / 1000);
    size();
    raf = requestAnimationFrame(loop);
    window.addEventListener("resize", size);
    still.addEventListener("change", onMotion);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", size); still.removeEventListener("change", onMotion); };
  }, [id]);
  return <canvas ref={ref} className="g-scene" aria-hidden />;
}
