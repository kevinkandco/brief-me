"use client";
import { PersonName } from "./person";
import { useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ItemPanel, PanelFacts, PanelSection } from "./itempanel";
import { DelegatePanel } from "./delegate";
import { AskPrep, PrepBody, PrepListen, listenMin, prepState } from "./prep";
import type { EvDetail } from "@/lib/calendar";
import type { Prep } from "@/lib/prep";
import "./eventpanel.css";

/**
 * A calendar event in the shared right panel (Dec 11). Tapping an event on Calendar or home's Rest of today
 * opens it here: when and where, how to join, who's coming and who said yes, the invite's own notes and links,
 * and the meeting prep when Brief Me built one. ‹ › (or ↑ ↓) step through the day's events.
 */
export type PanelEvent = { key: string; title: string; start: number; end: number; location: string | null; people: string[]; detail?: EvDetail };

const TZ = "America/Los_Angeles";
const t12 = (ms: number) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const dayName = (ms: number) => {
  const ymd = (x: number) => new Date(x).toLocaleDateString("en-CA", { timeZone: TZ });
  const d = ymd(ms), now = Date.now();
  if (d === ymd(now)) return "Today";
  if (d === ymd(now + 86_400_000)) return "Tomorrow";
  if (d === ymd(now - 86_400_000)) return "Yesterday";
  return new Date(ms).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: TZ });
};
const len = (s: number, e: number) => { const m = Math.round((e - s) / 60_000); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m} min`; };
const range = (s: number, e: number) => {
  const a = t12(s), b = t12(e);
  const am = (x: string) => x.slice(-2);
  return `${am(a) === am(b) ? a.slice(0, -3) : a}–${b}`.replace(/:00/g, "");
};
const initials = (n: string) => n.trim().split(/[\s@.]+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const nameOf = (p: { name: string | null; email: string | null }) => p.name ?? (p.email ? p.email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Someone");
const STATUS: Record<string, [string, string]> = { accepted: ["Going", "yes"], tentative: ["Maybe", "maybe"], declined: ["Not going", "no"], needsAction: ["No reply yet", "wait"] };

// ---- The invite's notes --------------------------------------------------------------------------------
// Google stores descriptions as plain text or simple HTML. Show it as text with working links, never as HTML.

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function toText(raw: string, named: Map<string, string>) {
  return raw
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, label: string) => {
      const l = label.replace(/<[^>]+>/g, "").trim();
      if (!l || l === href || href.includes(l) || /^https?:/.test(l)) return ` ${href} `;
      named.set(href.replace(/&amp;/g, "&"), l);
      return l;
    })
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h\d|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "\n• ").replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (m, k: string) => ENT[k] ?? (k.startsWith("#") ? String.fromCharCode(Number(k.slice(1))) : m))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
// Dial-in boilerplate that call tools paste into every invite: folded away by default.
const BOILER = /^(─|-{4,}|join (zoom|with google meet|microsoft teams)|meeting id|passcode|password|one tap mobile|dial by your location|find your local number|join by phone|more phone numbers|\+?\d[\d\s,#*()-]{7,}$|learn more about meet|please do not edit this section)/i;

function linkify(line: string, key: number): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    const i = m.index ?? 0;
    if (i > last) out.push(line.slice(last, i));
    out.push(<a key={`${key}-${i}`} href={m[0]} target="_blank" rel="noreferrer">{short(m[0])}</a>);
    last = i + m[0].length;
  }
  out.push(line.slice(last));
  return out;
}
function short(u: string) {
  try { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.length > 1 ? (x.pathname.length > 24 ? `${x.pathname.slice(0, 22)}…` : x.pathname) : ""}`; } catch { return u; }
}
/** "Google Doc", "Notion", "Figma"… for the link chips. */
function kind(u: string) {
  const h = (() => { try { return new URL(u).hostname; } catch { return ""; } })();
  if (/docs\.google\.com\/document/.test(u)) return "Google Doc";
  if (/docs\.google\.com\/spreadsheets/.test(u)) return "Google Sheet";
  if (/docs\.google\.com\/presentation/.test(u)) return "Google Slides";
  if (/drive\.google\.com/.test(h)) return "Drive";
  const map: [RegExp, string][] = [[/notion\.(so|site)/, "Notion"], [/figma\.com/, "Figma"], [/github\.com/, "GitHub"], [/linear\.app/, "Linear"], [/loom\.com/, "Loom"], [/miro\.com/, "Miro"], [/calendly\.com/, "Calendly"], [/slack\.com/, "Slack"], [/granola/, "Granola"]];
  return map.find(([r]) => r.test(h))?.[1] ?? h.replace(/^www\./, "");
}

function Notes({ raw, join }: { raw: string; join: string | null }) {
  const [all, setAll] = useState(false);
  const { lines, folded, links } = useMemo(() => {
    const named = new Map<string, string>();
    const text = toText(raw, named);
    const ls = text.split("\n");
    const cut = ls.findIndex((l) => BOILER.test(l.trim()));
    const body = (cut > 0 ? ls.slice(0, cut) : cut === 0 ? [] : ls).join("\n").trim();
    const seen = new Set<string>(join ? [join] : []);
    const links = [...named.keys(), ...[...text.matchAll(URL_RE)].map((m) => m[0])]
      .filter((u) => /^https?:/.test(u) && !/zoom\.us|meet\.google|teams\.microsoft|webex/i.test(u) && !seen.has(u) && seen.add(u))
      .map((u) => ({ u, label: named.get(u) ?? short(u) }));
    return { lines: body ? body.split("\n") : [], folded: cut >= 0 ? ls.slice(cut).join("\n").trim() : "", links };
  }, [raw, join]);
  const long = lines.length > 14;
  const shown = all || !long ? lines : lines.slice(0, 10);
  return (
    <>
      {lines.length ? (
        <PanelSection label="From the invite" rule aside={long ? <button type="button" onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</button> : null}>
          <div className="ev-notes">{shown.map((l, i) => <p key={i}>{l.trim() ? linkify(l, i) : " "}</p>)}</div>
        </PanelSection>
      ) : null}
      {links.length ? (
        <PanelSection label={`Linked · ${links.length}`} rule>
          <ul className="ev-links">{links.slice(0, 8).map(({ u, label }) => <li key={u}><a href={u} target="_blank" rel="noreferrer" title={u}><span className="k">{kind(u)}</span><span className="u">{label}</span><span aria-hidden>↗</span></a></li>)}</ul>
        </PanelSection>
      ) : null}
      {folded && !lines.length && !links.length ? <p className="ev-quiet">The invite only has dial-in details.</p> : null}
    </>
  );
}

function People({ d }: { d: EvDetail }) {
  const list = d.people.filter((p) => !p.self);
  const [open, setOpen] = useState(list.length <= 8);
  if (!list.length) return null;
  const order = ["accepted", "tentative", "needsAction", "declined"];
  const sorted = [...list].sort((a, b) => Number(b.organizer) - Number(a.organizer) || order.indexOf(a.status) - order.indexOf(b.status));
  const yes = list.filter((p) => p.status === "accepted").length;
  const shown = open ? sorted : sorted.slice(0, 6);
  return (
    <PanelSection label={`Who's on it · ${list.length + (d.people.some((p) => p.self) ? 1 : 0)}`} rule aside={<span>{yes ? `${yes} going` : "No replies yet"}</span>}>
      <ul className="ev-people">
        {shown.map((p, i) => {
          const [word, cls] = STATUS[p.status] ?? STATUS.needsAction;
          const n = nameOf(p);
          return (
            <li key={`${p.email}-${i}`}>
              <span className="ev-av">{initials(n)}</span>
              <span className="ev-pn"><b>{p.email && !p.self ? <PersonName name={p.name ?? n} email={p.email} back="Back to event" /> : n}</b><span>{[p.organizer ? "Organizer" : null, p.optional ? "Optional" : null, p.name && p.email ? p.email : null].filter(Boolean).join(" · ")}</span></span>
              <span className={`ev-rsvp ${cls}`}>{word}</span>
            </li>
          );
        })}
      </ul>
      {!open ? <button type="button" className="ev-more" onClick={() => setOpen(true)}>Show all {list.length}</button> : null}
    </PanelSection>
  );
}

export function EventPanel({ ev, prep, onClose, nav }: { ev: PanelEvent; prep: Prep | null; onClose: () => void; nav?: { pos: number; total: number; prev?: () => void; next?: () => void } }) {
  const [hand, setHand] = useState(false);
  const [p, setP] = useState(prep);
  const [was, setWas] = useState(prep);
  if (was !== prep) { setWas(prep); setP(prep); }
  if (hand && p?.loop_id) return <DelegatePanel loopId={p.loop_id} onClose={() => setHand(false)} />;
  const d = ev.detail;
  const now = Date.now();
  const live = ev.start <= now && ev.end > now;
  const ended = ev.end <= now;
  const inMin = Math.round((ev.start - now) / 60_000);
  const when = ended ? "Ended" : live ? "Happening now" : inMin < 60 ? `In ${inMin} min` : null;
  const others = d ? d.people.filter((x) => !x.self).length : ev.people.length;
  const join = d?.join ?? p?.join_url ?? null;
  const where = d?.location ?? ev.location;
  const mapHref = where && !/^https?:/.test(where) ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}` : null;
  const org = d?.organizer && !d.organizer.self ? nameOf({ name: d.organizer.name, email: d.organizer.email }) : d?.organizer?.self && others ? "You" : null;
  const mine = d?.mine ? STATUS[d.mine]?.[0] : null;
  const st = p ? prepState(p, now) : null;
  const ready = p && !p.nothing_new;
  return (
    <ItemPanel
      onClose={onClose}
      label={ev.title}
      nav={nav ? { ...nav, label: dayName(ev.start) } : undefined}
      eyebrow={<>{others ? "Meeting" : "Event"} · {dayName(ev.start)}{when ? <> · {live ? <i className="pp-dot" aria-hidden /> : null}{when}</> : null}</>}
      tone={live || (!ended && inMin <= 15) ? "now" : undefined}
      title={ev.title}
      lede={`${range(ev.start, ev.end)} · ${len(ev.start, ev.end)}${d?.recurring ? " · repeats" : ""}`}
      openHref={d?.link ?? p?.event_url ?? null}
      openLabel="Google Calendar"
      footer={(join || mapHref) && !ended || ready ? (
        <div className="pp-footbar ev-foot">
          {join && !ended ? <a className={`ev-go pp-join${live || inMin <= 15 ? " now" : ""}`} href={join} target="_blank" rel="noreferrer">Join{d?.joinLabel && d.joinLabel !== "the call" ? ` ${d.joinLabel}` : ""}</a>
            : mapHref && !ended ? <a className="ev-dir" href={mapHref} target="_blank" rel="noreferrer">Directions</a> : null}
          {ready ? <PrepListen id={p.id} minutes={listenMin(p)} label="Listen to prep" /> : null}
        </div>
      ) : undefined}
    >
      <PanelFacts rows={[
        ["Where", where ? (mapHref ? <a className="ev-a" href={mapHref} target="_blank" rel="noreferrer">{where}</a> : where) : null],
        ["Join", join ? <a className="ev-a" href={join} target="_blank" rel="noreferrer">{d?.joinLabel ?? "Call link"} · {short(join)}</a> : null],
        ["Organizer", org],
        ["You", mine && others ? mine : null],
        ["With", !d && ev.people.length ? ev.people.join(", ") : null],
      ]} />
      {p ? (
        <>
          {st !== "started" || ready ? <div className="ev-prep-h"><span>Meeting prep</span>{ready ? <span className="ev-ok">Ready {new Date(p.built_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }).replace(":00", "")}</span> : null}</div> : null}
          <PrepBody p={p} />
          {ready ? <AskPrep id={p.id} onPrep={setP} /> : null}
        </>
      ) : null}
      {d && !(ready && p?.brief.people?.length) ? <People d={d} /> : null}
      {d?.notes ? <Notes raw={d.notes} join={d.join} /> : null}
      {!d?.notes && !p ? <p className="ev-quiet">{d ? "No notes or agenda on the invite." : "I only know the time and title of this one. Open it in your calendar for more."}</p> : null}
    </ItemPanel>
  );
}

/** Opens the panel from ?ev=<key> on home or Calendar, and closes back to the page (keeping its other params). */
export function EventFromQuery({ events, preps }: { events: PanelEvent[]; preps: Prep[] }) {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const key = sp.get("ev");
  const i = key ? events.findIndex((e) => e.key === key) : -1;
  if (i < 0) return null;
  const ev = events[i];
  const sel = key!.replace(/[^\w-]/g, "");
  const go = (k: string | null) => {
    const q = new URLSearchParams(sp.toString());
    if (k) q.set("ev", k); else q.delete("ev");
    const s = q.toString();
    router.replace(`${path}${s ? `?${s}` : ""}`, { scroll: false });
  };
  const near = preps.filter((p) => Math.abs(new Date(p.start_at).getTime() - ev.start) < 60_000);
  const prep = near.find((p) => p.title.toLowerCase() === ev.title.toLowerCase()) ?? near[0] ?? null;
  return (
    <>
      <style>{`[data-ev="${sel}"]>.lr-main,[data-ev="${sel}"].h2-r{background:var(--mint2);border-radius:8px}`}</style>
      <EventPanel ev={ev} prep={prep} onClose={() => go(null)}
        nav={events.length > 1 ? { pos: i + 1, total: events.length, prev: i > 0 ? () => go(events[i - 1].key) : undefined, next: i < events.length - 1 ? () => go(events[i + 1].key) : undefined } : undefined} />
    </>
  );
}
