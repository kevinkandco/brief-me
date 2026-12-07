"use client";

import { useState } from "react";

/** A line of text with a Copy button (long prompts show their first line). */
export function CopyText({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="copyline">
      <code>{label ? text.split("\n")[0] : text}</code>
      <button type="button" className="link" onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1800); }); }}>
        {done ? "Copied" : label ?? "Copy"}
      </button>
    </span>
  );
}
