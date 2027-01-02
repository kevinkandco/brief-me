/** Small line icons for the rail and list rows (16px, currentColor). */
const P = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export type IconName = "home" | "inbox" | "hourglass" | "calendar" | "know" | "settings" | "check" | "clock" | "reply" | "open" | "nudge" | "play" | "focus" | "away" | "doc" | "x" | "pin" | "menu" | "filter" | "chev" | "mail" | "hash" | "free" | "dots" | "search" | "book" | "goal" | "bulb";

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const p = { ...P, width: size, height: size };
  switch (name) {
    case "home": return <svg {...p}><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /></svg>;
    case "inbox": return <svg {...p}><path d="M3 13l3-8h12l3 8v6H3z" /><path d="M3 13h5l1 2h6l1-2h5" /></svg>;
    case "hourglass": return <svg {...p}><path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9" /></svg>;
    case "calendar": return <svg {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
    case "know": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v.01M11 12h1v5h1" /></svg>;
    case "settings": return <svg {...p}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>;
    case "check": return <svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
    case "clock": return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "reply": return <svg {...p}><path d="M10 8L4 13l6 5" /><path d="M4 13h10a6 6 0 0 1 6 6" /></svg>;
    case "open": return <svg {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;
    case "nudge": return <svg {...p}><path d="M21 3L10 14M21 3l-7 18-4-7-7-4z" /></svg>;
    case "play": return <svg {...p}><path d="M7 5l12 7-12 7z" /></svg>;
    case "focus": return <svg {...p}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></svg>;
    case "away": return <svg {...p}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></svg>;
    case "doc": return <svg {...p}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></svg>;
    case "free": return <svg {...p}><circle cx="12" cy="12" r="8" strokeDasharray="3 3" /></svg>;
    case "dots": return <svg {...p}><path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={2.6} /></svg>;
    case "search": return <svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" /></svg>;
    case "book": return <svg {...p}><path d="M12 6c-2-1.500-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14" /></svg>;
    case "goal": return <svg {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.5" /></svg>;
    case "bulb": return <svg {...p}><path d="M9 17h6M10 20.5h4M12 3.5a6 6 0 0 0-3.600 10.800c.6.5.9 1.100.9 1.700h5.400c0-.6.3-1.200.9-1.700A6 6 0 0 0 12 3.500z" /></svg>;
    case "x": return <svg {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>;
    case "pin": return <svg {...p}><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" /></svg>;
    case "menu": return <svg {...p}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    case "filter": return <svg {...p}><path d="M4 6h16M7 12h10M10 18h4" /></svg>;
    case "chev": return <svg {...p}><path d="M6 9l6 6 6-6" /></svg>;
    case "mail": return <svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg>;
    case "hash": return <svg {...p}><path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" /></svg>;
  }
}

const SRC: Record<string, string> = { gmail: "M", slack: "#", claude: "✳", codex: "C", notion: "N", calendar: "▦", linear: "L", github: "G", asana: "A", sunsama: "S" };
const SRC_ICON: Record<string, IconName> = { gmail: "mail", slack: "hash", calendar: "calendar" };
/** The source's mark: a quiet grey line icon (Paper list rows), a mono letter for the rest. */
export function SourceMark({ source }: { source: string | null | undefined }) {
  const icon = SRC_ICON[source ?? ""];
  return <span className={`lr-src s-${source ?? "other"}`} aria-hidden>{icon ? <Icon name={icon} size={13} /> : SRC[source ?? ""] ?? "•"}</span>;
}

/** The Brief Me mark used in the app chrome (Paper): nine bars, the middle one full strength. */
export function Logo() {
  return (
    <svg width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">
      {[3, 7, 11, 5, 13, 8, 4, 10, 6].map((h, i) => (
        <rect key={i} x={i * 2.5} y={(14 - h) / 2} width="1.4" height={h} rx=".7" fill="currentColor" opacity={i === 4 ? 1 : 0.55} />
      ))}
    </svg>
  );
}
