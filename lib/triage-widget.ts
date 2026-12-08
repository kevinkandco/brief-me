/**
 * The triage card Claude renders inline (MCP Apps). One item at a time, the same actions as the app,
 * every tap recorded via triage_item with via='claude'. Self-contained apart from the MCP Apps client,
 * which we serve from our own origin so the default sandbox CSP only needs our domain.
 */
export const TRIAGE_UI = "ui://brief-me/triage.html";

export function triageWidgetHtml(origin: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:transparent;--card:#fff;--line:#E6EEE9;--line2:#DCE6E0;--ink:#0F1A15;--sub:#2B3A33;--mute:#4A5A52;--faint:#8A9A92;--teal:#1F6B4F;--tealtxt:#1F6B4F;--mint:#EAF3EE;--mint2:#F3F8F5;--hi:#B4361C;--hibg:#FBEDE9}
.dark{--card:#141C19;--line:rgba(255,255,255,.08);--line2:rgba(255,255,255,.14);--ink:#F2F6F4;--sub:rgba(242,246,244,.82);--mute:rgba(242,246,244,.58);--faint:rgba(242,246,244,.36);--teal:#3FA37C;--tealtxt:#3FA37C;--mint:rgba(63,163,124,.14);--mint2:rgba(63,163,124,.08);--hi:#F07A5A;--hibg:rgba(240,122,90,.12)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
.wrap{padding:4px}
.top{display:flex;align-items:center;gap:10px;margin-bottom:14px;font:600 10px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--mute)}
.top .bar{flex:0 0 72px;height:3px;border-radius:3px;background:var(--line);overflow:hidden}.top .bar i{display:block;height:100%;background:var(--teal)}
.top .sp{flex:1}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:22px;display:flex;flex-direction:column;gap:12px;box-shadow:0 1px 2px rgba(15,26,21,.04),0 8px 24px rgba(15,26,21,.06)}
.meta{display:flex;align-items:center;gap:8px;font:11px/1.2 ui-monospace,Menlo,monospace;color:var(--faint)}
.meta .pill{margin-left:auto;font:600 12px/1.2 Inter,system-ui,sans-serif;color:var(--mute)}
.meta .pill.now{color:var(--hi)}
h2{margin:0;font-size:22px;line-height:1.25;letter-spacing:-.02em;font-weight:700}
.who{display:flex;align-items:center;gap:10px;color:var(--sub);font-weight:500}
.av{width:24px;height:24px;border-radius:50%;background:var(--mint);color:var(--tealtxt);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600}

.why{font-size:14px;color:var(--mute)}.why b{color:var(--sub);font-weight:600}
.sum{font-size:13.5px;color:var(--sub)}
.draft{background:var(--mint2);border-radius:12px;padding:12px 14px}
.draft .h{font:500 10.5px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:var(--tealtxt);margin-bottom:6px}
.draft pre{margin:0;white-space:pre-wrap;font:14px/1.5 inherit;font-family:inherit;color:var(--sub);max-height:180px;overflow:auto}
.acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
button{font:500 14px/1 inherit;font-family:inherit;color:var(--sub);background:transparent;border:1px solid var(--line2);border-radius:999px;padding:10px 16px;cursor:pointer;display:inline-flex;gap:6px;align-items:center}
button:hover{color:var(--ink);border-color:var(--mute)}
button.pri{background:var(--teal);color:#fff;border-color:transparent;font-weight:600}
button kbd{font:10px ui-monospace,Menlo,monospace;opacity:.55}
.snz{display:none;gap:6px;flex-wrap:wrap;margin-top:8px}.snz.on{display:flex}
.link{color:var(--tealtxt);text-decoration:none;font-size:12.5px;cursor:pointer}
.done{text-align:center;padding:28px 12px}.done h2{margin-bottom:6px}.done p{color:var(--mute);margin:0}
.calls{margin-top:14px;border-top:1px solid var(--line);padding-top:12px}
.call{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line);font-size:13px}.call span{flex:1;color:var(--sub)}
.toast{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);background:var(--ink);border-radius:999px;padding:7px 14px;font-size:12px;color:var(--card);opacity:0;transition:opacity .2s}.toast.on{opacity:1}
</style></head><body><div class="wrap" id="root"><div class="top">Brief Me · Loading</div></div><div class="toast" id="toast"></div>
<script type="module">
import { App } from "${origin}/ext-apps-1.7.5.js";
const app = new App({ name: "Brief Me triage", version: "1.0.0" });
let items = [], calls = [], i = 0, cleared = 0, learned = 0, started = Date.now();
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const initials = (n) => String(n || "?").split(/\\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const toast = (t) => { const el = $("#toast"); el.textContent = t; el.classList.add("on"); setTimeout(() => el.classList.remove("on"), 1600); };
function theme() { /* light, like the app */ }

function render() {
  const root = $("#root");
  if (i >= items.length) {
    const secs = Math.round((Date.now() - started) / 1000);
    root.innerHTML = '<div class="card done"><h2>' + (items.length ? "All clear." : "Nothing needs you.") + '</h2><p>' +
      (items.length ? "Cleared " + cleared + " in " + Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0") + (learned ? ". Learned " + learned + " new " + (learned === 1 ? "thing" : "things") + " about what matters to you." : ".") : "Go do something else. I'll keep watch.") +
      '</p></div>' + callsHtml();
    bindCalls();
    app.updateModelContext?.({ content: [{ type: "text", text: "Triage finished: cleared " + cleared + ", lessons learned " + learned + "." }] }).catch(() => {});
    return;
  }
  const it = items[i];
  const src = it.source ? it.source[0].toUpperCase() + it.source.slice(1) : "Item";
  root.innerHTML =
    '<div class="top"><span style="color:var(--tealtxt)">Brief Me</span><span class="bar"><i style="width:' + Math.round(((i + 1) / items.length) * 100) + '%"></i></span><span>' + (i + 1) + "/" + items.length + '</span><span class="sp"></span><span>' + cleared + ' cleared</span></div>' +
    '<div class="card"><div class="meta"><span>' + esc(src) + "</span>" + (it.due_at ? "<span>· due " + esc(new Date(it.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })) + "</span>" : "") +
    '<span class="pill ' + esc(it.urgency) + '">' + esc(it.urgency === "now" ? "Now" : it.urgency === "today" ? "Today" : "Later") + "</span></div>" +
    "<h2>" + esc(it.title) + "</h2>" +
    (it.counterparty ? '<div class="who"><span class="av">' + esc(initials(it.counterparty)) + "</span>" + esc(it.counterparty) + "</div>" : "") +
    (it.summary ? '<div class="sum">' + esc(it.summary) + "</div>" : "") +
    (it.why ? '<div class="why"><b>Why this:</b> ' + esc(it.why) + "</div>" : "") +
    (it.draft_text ? '<div class="draft"><div class="h">Draft · in your Gmail</div><pre>' + esc(it.draft_text) + "</pre></div>" : "") +
    (it.source_url ? '<a class="link" id="open">Open in ' + esc(src) + " ↗</a>" : "") +
    "</div>" +
    '<div class="acts">' +
    (it.draft_text ? '<button class="pri" data-a="approve_draft">Looks good, I\\'ll send it <kbd>A</kbd></button>' : "") +
    '<button class="' + (it.draft_text ? "" : "pri") + '" data-a="done">Done <kbd>D</kbd></button>' +
    '<button data-a="snooze">Later <kbd>S</kbd></button>' +
    '<button data-a="dismiss">Dismiss <kbd>X</kbd></button>' +
    '<button data-a="not_important">Don\\'t show things like this</button>' +
    '<button data-a="keep">Skip</button></div>' +
    '<div class="snz" id="snz"><button data-s="later_today">In 3 hours</button><button data-s="tonight">Tonight, 6 PM</button><button data-s="tomorrow">Tomorrow, 9 AM</button><button data-s="weekend">Saturday, 10 AM</button><button data-s="next_week">Monday, 9 AM</button></div>';
  root.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => act(b.dataset.a)));
  root.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => act("snooze", b.dataset.s)));
  const o = $("#open"); if (o) o.onclick = () => app.openLink({ url: it.source_url });
}

function callsHtml() {
  if (!calls.length) return "";
  return '<div class="calls"><div class="top">Grade my calls</div>' + calls.map((c) =>
    '<div class="call" data-id="' + esc(c.id) + '"><span>' + esc((c.type === "draft" ? "Drafted: " : "Would interrupt: ") + c.summary) + '</span><button data-g="right">Right</button><button data-g="wrong">Wrong</button></div>').join("") + "</div>";
}
function bindCalls() {
  document.querySelectorAll(".call").forEach((row) => row.querySelectorAll("[data-g]").forEach((b) => (b.onclick = async () => {
    row.style.opacity = .4;
    await app.callServerTool({ name: "grade_call", arguments: { event_id: row.dataset.id, grade: b.dataset.g, via: "claude" } });
    if (b.dataset.g === "wrong") learned++;
    calls = calls.filter((c) => c.id !== row.dataset.id); row.remove(); toast("Graded. Thanks.");
  })));
}

async function act(action, snooze) {
  const it = items[i];
  if (action === "snooze" && !snooze) { $("#snz").classList.toggle("on"); return; }
  if (action !== "keep") {
    const r = await app.callServerTool({ name: "triage_item", arguments: { loop_id: it.id, action, snooze, via: "claude" } });
    if (r?.isError) { toast("Couldn't save that. Try again."); return; }
    cleared++;
    if (action === "not_important") { learned++; toast("Got it. I'll show fewer like this."); }
    else if (action === "dismiss") toast("Cleared");
    else if (action === "snooze") toast("Snoozed");
    else toast("Done");
  }
  i++; render();
}

document.addEventListener("keydown", (e) => {
  if (i >= items.length || e.metaKey || e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (k === "d") act("done"); else if (k === "s") act("snooze"); else if (k === "x") act("dismiss");
  else if (k === "a" && items[i]?.draft_text) act("approve_draft");
});

app.ontoolresult = (res) => {
  const d = res?.structuredContent || {};
  items = d.items || []; calls = d.calls || []; i = 0; cleared = 0; learned = 0; started = Date.now();
  render();
};
app.onhostcontextchanged = theme;
await app.connect();
theme(app.getHostContext?.());
</script></body></html>`;
}
