"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ItemPanel, PanelSection } from "../itempanel";
import { draftFlowAction, editFlowAction, forgetRuleAction, keepFlowAction, noticeNowAction, setFlowAction, setRuleAction } from "../actions/workflows";
import type { Flow, FlowDraft, Rule } from "@/lib/plantypes";
import "./workflows.css";

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const FROM = { starter: "Came with Brief Me", noticed: "Noticed from your sent mail", you: "Made by you" } as const;

/** What it does, in a few words for the list. */
const line = (f: FlowDraft) => f.steps.map((s, i) => (i ? `${i === f.steps.length - 1 ? "then " : ""}${s.text[0]?.toLowerCase() ?? ""}${s.text.slice(1)}` : s.text)).join(", ");

function Steps({ f }: { f: FlowDraft }) {
  return <ol className="wf-steps">{f.steps.map((s, i) => <li key={i}><span>{s.text}</span>{s.tool ? <small>{s.tool}</small> : null}</li>)}</ol>;
}

export function FlowsView({ flows, rules, looking, looked }: { flows: Flow[]; rules: Rule[]; looking: boolean; looked: number | null }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [draft, setDraft] = useState<{ flow: FlowDraft; from: Flow | null } | null>(null);
  const [change, setChange] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [, start] = useTransition();
  const run = async (key: string, f: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setBusy(key); setMsg(null);
    const r = await f().catch(() => ({ ok: false, error: "Couldn't do that. Try again in a minute." }));
    setBusy(null);
    if (!r.ok) { setMsg(r.error ?? "Couldn't do that."); return; }
    after?.();
    start(() => router.refresh());
  };
  const write = (text: string, from: Flow | null, base?: FlowDraft) => run("write", async () => {
    const r = await draftFlowAction(text, base ?? from);
    if (r.ok) { setDraft({ flow: r.flow, from }); setSaid(""); setChange(""); }
    return r;
  });
  const save = () => draft && run("save", () => (draft.from ? editFlowAction(draft.from.id, draft.flow) : keepFlowAction(draft.flow)), () => setDraft(null));

  const news = flows.filter((f) => f.state === "suggested");
  const yours = flows.filter((f) => f.state === "on");
  const cur = flows.find((f) => f.id === open) ?? null;
  const learned = cur ? rules.filter((r) => r.workflowId === cur.id && r.state !== "no") : [];
  const people = rules.filter((r) => !r.workflowId && r.person && r.state === "on");
  const shown = draft && draft.from?.id === cur?.id ? draft.flow : cur;

  return (
    <>
      <form className="wf-new" onSubmit={(e) => { e.preventDefault(); if (said.trim()) { setOpen(null); void write(said, null); } }}>
        <textarea rows={2} value={said} onChange={(e) => setSaid(e.target.value)} aria-label="Describe a new workflow" placeholder="Describe one. “When a customer asks for a refund, say yes, apologize once, and add a task to send it.”"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" className="primary" disabled={!said.trim() || busy === "write"}>{busy === "write" && !open ? "Writing…" : "Write it"}</button>
      </form>
      {msg ? <p className="wf-msg" role="alert">{msg}</p> : null}

      {draft && !draft.from ? (
        <section className="wf-card" aria-label="New workflow">
          <div className="eyebrow">New workflow</div>
          <h2>{draft.flow.name}</h2>
          <p><b>When</b> {draft.flow.when}</p>
          <p><b>How it reads</b> {draft.flow.how}</p>
          <Steps f={draft.flow} />
          <div className="btns"><button className="primary" disabled={!!busy} onClick={() => void save()}>Keep it</button><button onClick={() => { setSaid(""); setDraft(null); }}>Throw it out</button></div>
          <form className="wf-change" onSubmit={(e) => { e.preventDefault(); if (change.trim()) void write(change, null, draft.flow); }}>
            <input value={change} onChange={(e) => setChange(e.target.value)} placeholder="Tell me what to change…" aria-label="What to change" /><button type="submit" disabled={!change.trim() || !!busy}>{busy === "write" ? "Changing…" : "Change it"}</button>
          </form>
        </section>
      ) : null}

      <section className="wf-sec">
        <div className="wf-h"><span className="eyebrow">I noticed these</span>
          {looking || busy === "look" ? <span className="fine">Reading your last 90 days of sent mail…</span> : <button type="button" className="link" onClick={() => void run("look", noticeNowAction, () => setMsg(null))}>{looked ? "Look again" : "Look through my sent mail"}</button>}</div>
        {news.length ? news.map((f) => (
          <div key={f.id} className={`wf-row${open === f.id ? " on" : ""}`}>
            <button type="button" className="wf-open" onClick={() => { setDraft(null); setOpen(f.id); }}><b>{f.name}</b><span>{f.evidence ?? f.when}</span></button>
            <button type="button" className="wf-keep" disabled={!!busy} onClick={() => void run(f.id, () => setFlowAction(f.id, "on"))}>Keep it</button>
            <button type="button" className="link" disabled={!!busy} onClick={() => void run(f.id, () => setFlowAction(f.id, "off"))}>No</button>
          </div>
        )) : <p className="wf-none">{looked ? `Nothing new. I looked ${new Date(looked).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" })}, and I look again every week.` : "I haven't looked yet. I read what you've sent and find the replies you keep writing."}</p>}
      </section>

      <section className="wf-sec">
        <div className="wf-h"><span className="eyebrow">Yours</span></div>
        {yours.map((f) => (
          <div key={f.id} className={`wf-row${open === f.id ? " on" : ""}`}>
            <button type="button" className="wf-open" onClick={() => { setDraft(null); setOpen(f.id); }}><b>{f.name}</b><span>{line(f)}</span></button>
            <span className="wf-n">{f.used ? `Used ${times(f.used)}` : "Not used yet"}</span>
          </div>
        ))}
        {yours.length ? null : <p className="wf-none">None yet. Describe one above.</p>}
      </section>

      {people.length ? (
        <section className="wf-sec">
          <div className="wf-h"><span className="eyebrow">With certain people</span></div>
          {people.map((r) => <div key={r.id} className="wf-row"><span className="wf-open"><b>{r.personName ?? r.person}</b><span>{r.rule}{r.evidence ? ` · ${r.evidence}` : ""}</span></span><button type="button" className="link" disabled={!!busy} onClick={() => void run(r.id, () => forgetRuleAction(r.id))}>Forget</button></div>)}
        </section>
      ) : null}

      {cur && shown ? (
        <ItemPanel label={cur.name} eyebrow={FROM[cur.source]} title={shown.name} onClose={() => { setOpen(null); setDraft(null); }}
          lede={cur.used ? `Used ${times(cur.used)}. You changed ${cur.changed || "none"} of them before sending.` : cur.state === "suggested" ? cur.evidence ?? undefined : "Not used yet."}
          footer={draft ? (
            <div className="btns"><button className="primary" disabled={!!busy} onClick={() => void save()}>{busy === "save" ? "Saving…" : "Save the change"}</button><button onClick={() => setDraft(null)}>Never mind</button></div>
          ) : (
            <div className="btns">{cur.state === "suggested" ? <button className="primary" disabled={!!busy} onClick={() => void run(cur.id, () => setFlowAction(cur.id, "on"))}>Keep it</button> : null}
              <button disabled={!!busy} onClick={() => void run(cur.id, () => setFlowAction(cur.id, "off"), () => setOpen(null))}>{cur.state === "suggested" ? "Not this one" : "Remove it"}</button></div>
          )}>
          <PanelSection label="When"><p>{shown.when}</p></PanelSection>
          <PanelSection label="How it reads"><p>{shown.how || "However fits."}</p></PanelSection>
          <PanelSection label="What happens"><Steps f={shown} /></PanelSection>
          {learned.length ? (
            <PanelSection label="Learned from your edits">
              {learned.map((r) => (
                <div key={r.id} className="wf-rule"><span>{r.rule}{r.evidence ? <small>{r.evidence}</small> : null}</span>
                  {r.state === "asked" ? <button type="button" className="link" disabled={!!busy} onClick={() => void run(r.id, () => setRuleAction(r.id, "on"))}>Always do that</button> : null}
                  <button type="button" className="link" disabled={!!busy} onClick={() => void run(r.id, () => (r.state === "asked" ? setRuleAction(r.id, "no") : forgetRuleAction(r.id)))}>{r.state === "asked" ? "No" : "Forget"}</button></div>
              ))}
            </PanelSection>
          ) : null}
          <form className="wf-change" onSubmit={(e) => { e.preventDefault(); if (change.trim()) void write(change, cur, shown); }}>
            <input value={change} onChange={(e) => setChange(e.target.value)} placeholder="Tell me what to change…" aria-label="What to change" /><button type="submit" disabled={!change.trim() || !!busy}>{busy === "write" ? "Changing…" : "Change it"}</button>
          </form>
        </ItemPanel>
      ) : null}
    </>
  );
}
