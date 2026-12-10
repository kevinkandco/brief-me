"use client";

import { useState, useTransition } from "react";
import { unblock } from "./actions/blocks";
import { Icon } from "./icons";

/** Take a held block back off the calendar. */
export function UnblockButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [gone, setGone] = useState(false);
  if (gone) return <span className="lr-btn ghost" aria-hidden />;
  return (
    <button type="button" className="lr-btn" title="Cancel this block" aria-label="Cancel this block" disabled={pending}
      onClick={() => start(async () => { const r = await unblock(id); if (r.ok) setGone(true); })}>
      <Icon name="x" size={13} />
    </button>
  );
}
