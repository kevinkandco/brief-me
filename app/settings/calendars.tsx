"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel, PanelSection } from "../itempanel";
import { setBlockTargets, setCalendarChoice } from "../actions/calendars";
import type { Cal, Choice } from "@/lib/calprefs";
import "./calendars.css";

/**
 * Settings › Calendars (Paper Pa19 A). A settings row whose value says what counts ("3 busy · 2 shown · 7 off");
 * tapping it opens the shared right panel (a tall sheet on phones) with one Busy / Show / Off choice per
 * calendar, grouped by account, and which calendars Block it writes to.
 */
const key = (c: Pick<Cal, "acct" | "id">) => (c.id === "primary" ? `${c.acct}|primary` : c.id);
const KIND: Record<Cal["kind"], string> = { mine: "Yours", shared: "Shared with you", subscribed: "Subscribed, read only" };

export function summary(cals: Cal[]) {
  const n = (c: Choice) => cals.filter((x) => x.choice === c).length;
  return [n("busy") ? `${n("busy")} busy` : null, n("show") ? `${n("show")} shown` : null, n("off") ? `${n("off")} off` : null].filter(Boolean).join(" · ") || "None";
}

export function CalendarsRow({ cals: initial, needsList, targets: initialTargets, open: startOpen }: {
  cals: Cal[]; needsList: { acct: string; email: string | null }[]; targets: string[]; open?: boolean;
}) {
  const [open, setOpen] = useState(!!startOpen);
  const [cals, setCals] = useState(initial);
  const [targets, setTargets] = useState(initialTargets);
  const [showOff, setShowOff] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const warn = needsList.length > 0 || cals.some((c) => c.fresh);

  const choose = (c: Cal, choice: Choice, sure = false) => {
    const k = key(c);
    // Turning off (or down to shown) a calendar Block it writes to: say what happens to your blocks first.
    if (!sure && choice !== "busy" && targets.includes(k) && choice === "off") { setConfirm(k); return; }
    setConfirm(null);
    setCals((xs) => xs.map((x) => (key(x) === k ? { ...x, choice, guessed: false, fresh: false } : x)));
    if (choice === "off") setTargets((ts) => ts.filter((t) => t !== k));
    start(async () => { await setCalendarChoice(k, choice); router.refresh(); });
  };
  const toggleTarget = (k: string) => {
    const next = targets.includes(k) ? targets.filter((t) => t !== k) : [...targets, k];
    setTargets(next);
    start(async () => { await setBlockTargets(next); });
  };

  const accounts = [...new Map(cals.map((c) => [c.acct, c.email])).entries()];
  const writable = cals.filter((c) => c.canWrite && c.choice !== "off");

  const row = (c: Cal) => {
    const k = key(c);
    const why = c.primary ? `Your main calendar${targets.includes(k) ? " · Block it writes here" : ""}` : KIND[c.kind];
    return (
      <li key={k} className="cal-row">
        <div className="cal-main">
          <i className={`cal-dot${c.choice === "off" ? " off" : ""}`} style={c.color ? { ["--c" as string]: c.color } : undefined} aria-hidden />
          <span className="cal-t">
            <b>{c.name}{c.fresh ? <em className="cal-new">New</em> : null}</b>
            <small>{why}{c.guessed && !c.primary ? <> · my guess</> : null}</small>
          </span>
          <span className="cal-seg" role="group" aria-label={`${c.name}: busy, show or off`}>
            {(["busy", "show", "off"] as Choice[]).map((ch) => (
              <button key={ch} type="button" aria-pressed={c.choice === ch} className={ch} onClick={() => choose(c, ch)}>{ch === "busy" ? "Busy" : ch === "show" ? "Show" : "Off"}</button>
            ))}
          </span>
        </div>
        {confirm === k ? (
          <div className="cal-confirm">
            <p>Block it writes here. Blocks already on this calendar stay, and still start on time. {writable.filter((w) => key(w) !== k && targets.includes(key(w))).length ? "New blocks go on your other picked calendars." : "New blocks will stay in Brief Me only, with nothing on your calendar."}</p>
            <div><button type="button" className="primary sm" onClick={() => choose(c, "off", true)}>Turn it off</button><button type="button" className="sm" onClick={() => setConfirm(null)}>Keep it busy</button></div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <details className="set" id="calendars" open={false} onClick={(e) => { e.preventDefault(); setOpen(true); }}>
        <summary>
          <span className="set-l">Calendars</span>
          <span className="set-v">{warn ? <i className="dot warn" aria-label="Needs you" /> : null}{cals.length ? summary(cals) : "Not connected"}</span>
          <svg className="chev" width="7" height="12" viewBox="0 0 7 12" fill="none" aria-hidden="true"><path d="M1 1l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </summary>
      </details>
      {open ? (
        <ItemPanel
          onClose={() => setOpen(false)}
          eyebrow="Settings"
          title="Calendars"
          lede="Busy calendars are what I plan your day around. Shown ones you'll see on your Calendar, but they never take your time."
          openHref="https://calendar.google.com/calendar/u/0/r/settings"
          openLabel="Google Calendar"
          label="Calendars"
          footer={<p className="cal-foot">New calendars start on my best guess and get a New tag here. Changes count right away.</p>}
        >
          {needsList.length ? (
            <div className="cal-need">
              <i className="dot warn" aria-hidden />
              <p>Right now I only read the main calendar on {needsList.map((a) => a.email ?? "this account").join(" and ")}. Reconnect once and Google will let me see the rest of your calendars. Read only, nothing changes there.</p>
              <a className="btn sm primary" href="/api/google/connect?add=1">Reconnect</a>
            </div>
          ) : null}
          {!cals.length ? <p className="fine">Connect Google in Connected to pick calendars here.</p> : null}
          {accounts.map(([acct, email]) => {
            const mine = cals.filter((c) => c.acct === acct);
            const on = mine.filter((c) => c.choice !== "off" || c.fresh || key(c) === confirm);
            const off = mine.filter((c) => !on.includes(c));
            return (
              <PanelSection key={acct} label={email ?? "Google"} aside={`${mine.length} ${mine.length === 1 ? "calendar" : "calendars"}`}>
                <ul className="cal-list">
                  {on.map(row)}
                  {off.length && showOff ? off.map(row) : null}
                  {off.length && !showOff ? (
                    <li className="cal-row cal-offs">
                      <button type="button" onClick={() => setShowOff(true)}>
                        <i className="cal-dot off" aria-hidden />
                        <span className="cal-t"><b>{off.length} off</b><small>{off.slice(0, 3).map((c) => c.name).join(", ")}{off.length > 3 ? ` +${off.length - 3}` : ""}</small></span>
                        <span className="cal-more">Show all ›</span>
                      </button>
                    </li>
                  ) : null}
                </ul>
              </PanelSection>
            );
          })}
          {writable.length ? (
            <PanelSection label="Block it puts busy time on" rule>
              <ul className="cal-list">
                {writable.map((c) => (
                  <li key={key(c)} className="cal-row">
                    <label className="cal-target">
                      <input type="checkbox" checked={targets.includes(key(c))} onChange={() => toggleTarget(key(c))} />
                      <span>{c.name}<small>{[c.name !== c.email ? c.email : null, c.primary ? "main calendar" : KIND[c.kind].toLowerCase()].filter(Boolean).map((x) => ` · ${x}`).join("")}</small></span>
                    </label>
                  </li>
                ))}
              </ul>
              <p className="fine">So people who book you on these calendars see you&apos;re busy. Blocks already on your calendar stay where they are; only new ones follow this.</p>
            </PanelSection>
          ) : null}
        </ItemPanel>
      ) : null}
    </>
  );
}
