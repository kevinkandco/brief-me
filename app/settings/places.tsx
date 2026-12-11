"use client";
import { useState, useTransition } from "react";
import { ItemPanel, PanelSection } from "../itempanel";
import { savePlacesAction } from "../actions";
import { runsLabel, type Place, type Places } from "@/lib/placeline";
import "./places.css";

/**
 * Settings › Claude: where hand-offs work (Paper Pa1A, F). One row per project: the words that match its tasks
 * (Sunsama channel, topic, title), where it runs (cloud, or a Mac folder through Remote Control), the repo code
 * goes to (or none), and which connectors Claude may read. Anything matching no project runs in the plain cloud
 * with no repo, so a personal task never lands in a work folder.
 */
export function PlacesRow({ places, open: startOpen }: { places: Places; open?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const [list, setList] = useState<Place[]>(places.projects);
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, start] = useTransition();
  const envs = places.seen?.envs ?? [];
  const macs = envs.filter((e) => e.kind === "bridge");
  const connectors = places.seen?.connectors ?? [];

  const save = (next: Place[]) => {
    setList(next);
    setSaved(false);
    start(async () => { const r = await savePlacesAction(next); setList(r); setSaved(true); });
  };
  const patch = (id: string, p: Partial<Place>) => setList((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const add = () => {
    const id = `p${Date.now().toString(36)}`;
    setList((xs) => [...xs, { id, name: "", match: [], runs: "cloud", repo: null, reads: null }]);
    setEditing(id);
  };
  const noRepo = list.filter((x) => !x.repo).map((x) => x.name);

  const row = (x: Place) => {
    const on = editing === x.id;
    return (
      <li key={x.id} className="pl-row">
        <div className="pl-main">
          <span className="pl-t">
            <b>{x.name || "New project"}</b>
            <small>{x.match.length ? x.match.join(", ") : "No words yet"}</small>
          </span>
          <span className="pl-chips">
            <i>{runsLabel(x.runs, envs)}</i>
            <i>{x.repo ?? "No repo"}</i>
            <i>{x.reads?.length ? `Reads ${x.reads.join(", ")}` : "Reads all your connectors"}</i>
          </span>
          <button type="button" className="pl-edit" onClick={() => setEditing(on ? null : x.id)}>{on ? "Done" : "Edit"}</button>
        </div>
        {on ? (
          <div className="pl-form">
            <label><span>Name</span><input value={x.name} placeholder="The Sound" onChange={(e) => patch(x.id, { name: e.target.value })} /></label>
            <label><span>Matches tasks with</span><input value={x.match.join(", ")} placeholder="the sound, sound deck" onChange={(e) => patch(x.id, { match: e.target.value.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean) })} /><small>Your Sunsama channel, the topic, or words in the title. Comma between each.</small></label>
            <label><span>Runs in</span>
              <select value={x.runs} onChange={(e) => patch(x.id, { runs: e.target.value })}>
                <option value="cloud">Cloud (works while your Mac sleeps)</option>
                {macs.map((m) => <option key={m.id} value={m.id}>{runsLabel(m.id, envs)} (only when your Mac is on)</option>)}
              </select>
              {!macs.length ? <small>Mac folders you&apos;ve opened in Claude Code show up here after the next check-in.</small> : null}
            </label>
            <label><span>Code goes to</span><input value={x.repo ?? ""} placeholder="No repo (owner/name to add one)" onChange={(e) => patch(x.id, { repo: e.target.value.trim() || null })} /><small>Always a new branch and a draft pull request. Leave empty and Claude never opens a repo for this project.</small></label>
            {connectors.length ? (
              <div className="pl-reads"><span>Can read</span>
                <div>
                  <button type="button" aria-pressed={!x.reads} onClick={() => patch(x.id, { reads: null })}>All</button>
                  {connectors.map((c) => {
                    const sel = !!x.reads?.includes(c);
                    return <button key={c} type="button" aria-pressed={sel} onClick={() => patch(x.id, { reads: sel ? (x.reads ?? []).filter((r) => r !== c) : [...(x.reads ?? []), c] })}>{c}</button>;
                  })}
                </div>
              </div>
            ) : null}
            <div className="pl-btns">
              <button type="button" className="primary sm" disabled={busy || !x.name.trim()} onClick={() => { save(list); setEditing(null); }}>{busy ? "Saving…" : "Save"}</button>
              <button type="button" className="sm ghost" onClick={() => { save(list.filter((y) => y.id !== x.id)); setEditing(null); }}>Remove</button>
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <>
      <details className="set" id="claude" open={false} onClick={(e) => { e.preventDefault(); setOpen(true); }}>
        <summary>
          <span className="set-l">Where Claude works</span>
          <span className="set-v">{list.length} {list.length === 1 ? "project" : "projects"}{noRepo.length ? ` · ${noRepo[0]} stays out of repos` : ""}</span>
          <svg className="chev" width="7" height="12" viewBox="0 0 7 12" fill="none" aria-hidden="true"><path d="M1 1l5 5-5 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </summary>
      </details>
      {open ? (
        <ItemPanel
          onClose={() => setOpen(false)}
          eyebrow="Settings"
          title="Where Claude works"
          lede="When you hand something to Claude, it starts from these. You can change it on any hand-off."
          label="Where Claude works"
          footer={<p className="pl-foot">{saved ? "Saved. New hand-offs use this right away." : "A task that matches no project runs in the cloud with no repo."}</p>}
        >
          <PanelSection label="By project" aside="First match wins">
            <ul className="pl-list">{list.map(row)}</ul>
            <button type="button" className="link pl-add" onClick={add}>+ Add a project</button>
          </PanelSection>
          <PanelSection label="Anything else" rule>
            <p className="pl-else">Runs in the cloud with no repo and no project folder. It only opens a repo when the item itself links to one, like a GitHub issue.</p>
          </PanelSection>
        </ItemPanel>
      ) : null}
    </>
  );
}
