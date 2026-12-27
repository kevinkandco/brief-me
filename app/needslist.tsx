"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LGroup, LRow, type LRowProps } from "./lrow";
import { WaitRow, type WaitLine } from "./comesback";
import { createPortal } from "react-dom";
import { Rows, type RowItem } from "./rows";
import { DelegatePanel } from "./delegate";
import { HeldRow, type HeldLine } from "./backto";
import type { LaterDefaults } from "@/lib/later";

/**
 * The Needs you (and Waiting on others) list in the standard rows, with each row opening the shared item panel (draft, email,
 * actions, arrow keys). The panel comes from <Rows>, kept mounted but with its own list hidden, so this page
 * gets the same panel as the brief without a second copy of it.
 */
export function NeedsList({ groups, items, canWrite, canSend, later, initial, delegates }: { groups: { label: string; rows: LRowProps[]; /** Orange heading. */ now?: boolean; /** Things you're waiting on, by the date they come back (app/comesback.tsx). */ waits?: { id: string; w: WaitLine }[]; /** Claude finished these early; they wait for their day (app/backto.tsx). */ held?: HeldLine[] }[]; items: RowItem[]; canWrite: boolean; canSend: boolean; later?: Partial<LaterDefaults> | null; initial?: string | null;
  /** Items handed to a person: these open the hand-off panel (what went out, each nudge, what came back), not the email. */
  delegates?: string[] }) {
  // initial: the item an alert pointed at (/needs?open=<id>), open in the panel as the page loads.
  const [open, setOpen] = useState<{ id: string; n: number } | null>(initial ? { id: initial, n: 0 } : null);
  const router = useRouter();
  // When the panel closes (it drops body.has-ipanel), refresh so rows acted on in the panel leave the list.
  useEffect(() => {
    if (!open) return;
    let was = document.body.classList.contains("has-ipanel");
    const mo = new MutationObserver(() => {
      const now = document.body.classList.contains("has-ipanel");
      if (was && !now) {
        setOpen(null);
        // Drop ?open= so a refresh or Back doesn't reopen the item that was just handled.
        if (new URLSearchParams(window.location.search).has("open")) router.replace(window.location.pathname, { scroll: false });
        else router.refresh();
      }
      was = now;
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, [open, router]);
  // Rows with an item behind them open the panel; anything else (a running hand-off) follows its own link.
  const inPanel = new Set(items.map((i) => i.id));
  return (
    <>
      {groups.map((g) => (
        <LGroup key={g.label} label={g.label} now={g.now}>
          {g.waits?.map(({ id, w }) => <WaitRow key={id} id={id} w={w} selected={open?.id === id} onOpen={() => setOpen((o) => ({ id, n: (o?.n ?? 0) + 1 }))} />)}
          {g.held?.map((h) => <HeldRow key={h.dispatchId} h={h} />)}
          {g.rows.map((r) => <LRow key={r.id} {...r} selected={open?.id === r.id} onOpen={inPanel.has(r.id) ? () => setOpen((o) => ({ id: r.id, n: (o?.n ?? 0) + 1 })) : undefined} />)}
        </LGroup>
      ))}
      {open && delegates?.includes(open.id) ? createPortal(
        <DelegatePanel key={`${open.id}-${open.n}`} loopId={open.id} onClose={() => { setOpen(null); router.refresh(); }} />, document.body,
      ) : open ? (
        <div className="panelhost">
          <Rows key={`${open.id}-${open.n}`} items={items} focus={open.id} brief canWrite={canWrite} canSend={canSend} later={later} />
        </div>
      ) : null}
    </>
  );
}
