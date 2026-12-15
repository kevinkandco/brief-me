"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { liveReplies } from "./actions";
import "./movecard.css";

/**
 * Answers in a conversation you're in (Paper Pa1R B, Dec 15). For 20 minutes after Kevin replies from Brief Me,
 * their answer shows up where he is: if that item is open, the panel refreshes in place; on any other page, a
 * quiet card in the corner (no sound) with Open. In Focus or Away nothing shows; it waits for after.
 * The poll also tells the server the app is on screen, so it doesn't send a phone banner on top.
 */
const EVERY_MS = 15_000;
type Live = Awaited<ReturnType<typeof liveReplies>>["items"][number];

export function LiveReplies() {
  const router = useRouter();
  const path = usePathname() ?? "";
  const since = useRef(Date.now() - 2 * 60_000);
  const shown = useRef<Set<string>>(new Set());
  const [card, setCard] = useState<Live | null>(null);
  const off = path.startsWith("/login") || path.startsWith("/landing") || path.startsWith("/k/");

  useEffect(() => {
    if (off) return;
    try { for (const k of JSON.parse(sessionStorage.getItem("bm_live_seen") ?? "[]") as string[]) shown.current.add(k); } catch { /* fresh */ }
    let stop = false;
    const tick = async () => {
      if (stop || document.visibilityState !== "visible") return;
      const r = await liveReplies(since.current).catch(() => null);
      if (!r) return;
      const fresh = r.items.filter((i) => i.at && !shown.current.has(`${i.id}|${i.at}`));
      if (!fresh.length) return;
      for (const i of fresh) shown.current.add(`${i.id}|${i.at}`);
      try { sessionStorage.setItem("bm_live_seen", JSON.stringify([...shown.current].slice(-40))); } catch { /* ignore */ }
      if (r.held) return; // Focus or Away: it waits with the move ready
      // Bring the lists and any open panel up to date in place.
      router.refresh();
      const top = fresh[0];
      const openHere = document.querySelector(`[data-row="${top.id}"].sel`) || new URLSearchParams(location.search).get("open") === top.id;
      if (!openHere) setCard(top);
    };
    tick();
    const t = setInterval(tick, EVERY_MS);
    const onVis = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { stop = true; clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [off, router]);

  useEffect(() => {
    if (!card) return;
    const t = setTimeout(() => setCard(null), 20_000);
    return () => clearTimeout(t);
  }, [card]);

  if (!card || off) return null;
  const first = card.from.split(/\s+/)[0] || "They";
  const said = card.text.length > 90 ? `${card.text.slice(0, 90)}…` : card.text;
  return (
    <div className="lrt" role="status">
      <div className="lrt-h">{first} replied<button type="button" aria-label="Dismiss" onClick={() => setCard(null)}>✕</button></div>
      <p>&ldquo;{said}&rdquo;{card.move ? ` ${card.move}` : ""}</p>
      <a href={`/needs?open=${card.id}`} onClick={() => setCard(null)}>Open</a>
    </div>
  );
}
