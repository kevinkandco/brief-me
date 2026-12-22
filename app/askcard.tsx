"use client";

import { useEffect, useState } from "react";
import { EmailFrame, PanelSection } from "./itempanel";
import { fyiMail } from "./actions";
import { reasonLine } from "@/lib/callline";
import type { Original } from "@/lib/original";
import type { Ask } from "@/lib/calls";
import "./askcard.css";

/** One line for every call: "Brought to you:", "Kept out:" or "Not sure:", then why, in plain words (Paper Pa1Z). */
export function CallLine({ label, reason }: { label: "Brought to you" | "Kept out" | "Not sure"; reason: string | null }) {
  if (!reason) return null;
  return <p className={`call-line${label === "Not sure" ? " unsure" : ""}`}><b>{label}:</b> {reason}</p>;
}

const at = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** A question in triage (Paper Pa1Z, B and E): an email I wasn't sure about. It isn't on your list, so there's nothing to do but answer. */
export function AskCard({ a, prov, busy, onAnswer }: { a: Ask; prov: string; busy: boolean; onAnswer: (how: "yes" | "no" | "skip") => void }) {
  const [mail, setMail] = useState<Original | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    fyiMail(a.mail).then((r) => { if (on) setMail(r.ok ? r.mail : null); }).catch(() => { if (on) setMail(null); });
    return () => { on = false; };
  }, [a.mail]);
  const read = a.kind === "read";
  const what = a.provider === "slack" ? "messages" : "emails";
  return (
    <div className="tri-card ask">
      <div className="prov">{prov}</div>
      <h2>{a.title}</h2>
      {a.summary ? <p>{a.summary}</p> : null}
      <CallLine label="Not sure" reason={reasonLine(a.why)} />
      <PanelSection label={`The ${what.replace(/s$/, "")}`} rule>
        <div className="ip-mail">
          <div className="ip-mail-in">
            <div className="ip-mail-h"><span><b>{mail?.from ?? a.from}</b></span><span>{at(a.at)}</span></div>
            {mail === undefined ? <div className="ip-mail-t ask-wait" aria-busy="true">Opening the email…</div> : <EmailFrame html={mail?.html} text={mail?.text ?? a.snippet} />}
          </div>
        </div>
      </PanelSection>
      <p className="ask-q"><b>{read ? "Want this in Reading?" : `Do you want ${what} like this one?`}</b>{read ? " Either way, it stays out of triage." : ""}</p>
      <div className="tri-btns">
        <button type="button" className="yes" disabled={busy} onClick={() => onAnswer("yes")}>{read ? "Yes, every issue" : "Bring me these"}</button>
        <button type="button" disabled={busy} onClick={() => onAnswer("no")}>{read ? "No thanks" : "Keep these out"}</button>
        <button type="button" className="tri-skip" disabled={busy} onClick={() => onAnswer("skip")}>Skip</button>
      </div>
      <div className="tri-keys">{read ? "Y every issue · N no thanks · S skip" : "Y bring them · N keep out · S skip"}</div>
    </div>
  );
}
