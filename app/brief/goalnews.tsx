"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { blockTime } from "../actions/blocks";
import { markFresh } from "../blockmenu";
import { GoalPic } from "../goaltag";
import type { goalNews } from "@/lib/goalweek";

type Item = Awaited<ReturnType<typeof goalNews>>[number];

/** Your goals in the brief: only what changed, one line and one button each. Nothing changed, nothing shows. */
export function GoalNews({ items }: { items: Item[] }) {
  if (!items.length) return null;
  return (
    <section className="lb gn" id="ch-goals">
      <div className="b-label">Your goals <span className="hint-r">Only what changed</span></div>
      <ul>{items.map((g) => <Row key={g.id} g={g} />)}</ul>
    </section>
  );
}

function Row({ g }: { g: Item }) {
  const router = useRouter();
  const [busy, go] = useTransition();
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const a = g.act;
  const block = () => a.kind === "block" && go(async () => {
    setErr(null);
    const min = Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60_000);
    const r = await blockTime({ mode: "focus", start: a.start, end: a.end, title: null, tasks: [{ key: a.key, title: a.title, url: null, minutes: min, source: null }] }).catch(() => null);
    if (!r?.ok) { setErr(r && "error" in r ? r.error : "Couldn't block it"); return; }
    markFresh(r.id); setDone(true); router.refresh();
  });
  return (
    <li>
      <GoalPic icon={g.icon} tone={g.tone} size={15} />
      <span className="t"><Link href={`/goals?open=${g.id}`}>{g.name}</Link><small>{err ?? g.line}</small></span>
      {a.kind === "link" ? <Link className="gn-b" href={a.href}>{a.label}</Link>
        : done ? <span className="gn-ok" role="status">Blocked</span>
        : <button type="button" className="gn-b" disabled={busy} onClick={block}>{busy ? "Blocking…" : a.label}</button>}
    </li>
  );
}
