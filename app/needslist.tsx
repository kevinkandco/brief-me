"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LGroup, LRow, type LRowProps } from "./lrow";
import { Rows, type RowItem } from "./rows";
import type { LaterDefaults } from "@/lib/later";

/**
 * The Needs you list in the standard rows, with each row opening the shared item panel (draft, email,
 * actions, arrow keys). The panel comes from <Rows>, kept mounted but with its own list hidden, so this page
 * gets the same panel as the brief without a second copy of it.
 */
export function NeedsList({ groups, items, canWrite, canSend, later, initial }: { groups: { label: string; rows: LRowProps[] }[]; items: RowItem[]; canWrite: boolean; canSend: boolean; later?: Partial<LaterDefaults> | null; initial?: string | null }) {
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
        if (new URLSearchParams(window.location.search).has("open")) router.replace("/needs", { scroll: false });
        else router.refresh();
      }
      was = now;
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, [open, router]);
  return (
    <>
      {groups.map((g) => (
        <LGroup key={g.label} label={g.label}>
          {g.rows.map((r) => <LRow key={r.id} {...r} selected={open?.id === r.id} onOpen={() => setOpen((o) => ({ id: r.id, n: (o?.n ?? 0) + 1 }))} />)}
        </LGroup>
      ))}
      {open ? (
        <div className="panelhost">
          <Rows key={`${open.id}-${open.n}`} items={items} focus={open.id} brief canWrite={canWrite} canSend={canSend} later={later} />
        </div>
      ) : null}
    </>
  );
}
