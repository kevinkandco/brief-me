const fs = require("fs");
const script = fs.readFileSync(process.argv[2], "utf8");
const shim = fs.readFileSync(__dirname + "/shim.js", "utf8");
const html = `<!doctype html><html><head><style>
body{margin:0;padding:28px;background:#f2f2f0;font-family:-apple-system,system-ui,sans-serif;color:#111}
h2{font:600 13px ui-monospace,Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#666;margin:26px 0 10px}
.row{display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap}
.lock{background:linear-gradient(160deg,#3b4a5a,#1d2630 60%,#2c2a35);border-radius:28px;padding:22px;display:flex;gap:14px;align-items:center;width:470px;box-sizing:border-box}.lock>*{flex-shrink:0}
.lock .w{color:#fff;filter:grayscale(1)} .lock .fam-r{justify-content:center}
.fam-r{width:158px;height:72px;overflow:hidden} .fam-c{width:72px;height:72px;border-radius:50%;justify-content:center} .fam-i{color:#fff;font:600 15px -apple-system,system-ui;width:200px;overflow:hidden}
.accbg{background:rgba(255,255,255,.18)}
.home{background:url() , linear-gradient(140deg,#c8d3c4,#8fa69a);border-radius:28px;padding:22px;display:flex;gap:18px}
.fam-s{width:170px;height:170px;border-radius:22px;box-sizing:border-box;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.18)}
.fam-m{width:364px;height:170px;border-radius:22px;box-sizing:border-box;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.18)}
.cap{font:12px -apple-system,system-ui;color:#555;margin-top:6px}
</style></head><body><div id=root></div><script>
${shim}
async function run(family, pulse, fail, param) {
  const config = { widgetFamily: family, runsInWidget: family.startsWith("accessory") ? false : true, runsInAccessoryWidget: family.startsWith("accessory") };
  const args = { widgetParameter: param || "", queryParameters: {} };
  class Request { constructor(){} async loadJSON(){ if (fail) throw new Error("offline"); return JSON.parse(JSON.stringify(pulse)); } }
  let out; const Script = { setWidget: (w) => out = w, complete(){}, name: () => "BriefMeWidget" };
  await (async () => { ${script} })();
  return out.el;
}
const today = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
const runs = [8,9,10,11,12,13].map(h => today(h, 38));
const base = { needs: 0, urgent: 0, runs_today: runs, next_brief: today(30, 45), check_late: false, away: null,
  labels: { next_check: "2:37 PM", last_check: "1:38 PM", next_brief: "Mon 6:45 AM" }, open: "/" };
const inMin = (m) => new Date(Date.now() + m * 60000).toISOString();
const meet = (title, m, label) => ({ title, at: inMin(m), end: inMin(m + 30), label, people: [], now: m <= 0, in_min: m });
const S = {
  "All calm": { ...base, state: "calm", next_meeting: meet("Coffee with Steve", 95, "2:30 PM") },
  "All calm, nothing on the calendar": { ...base, state: "calm" },
  "Worth a look": { ...base, state: "look", needs: 2, open: "/triage", top: { title: "Reply to Micah about the Firecrawl contract", who: "Micah", urgency: "today" }, next_meeting: meet("Design review", 20, "1:00 PM") },
  "Needs you now": { ...base, state: "now", needs: 1, urgent: 1, open: "/triage", top: { title: "Sign the lease renewal before 5pm", who: "Dana", urgency: "now" } },
  "In a meeting": { ...base, state: "calm", next_meeting: meet("Weekly sync", -10, "12:00 PM") },
  "Private lock screen (Parameter: private)": { ...base, state: "look", needs: 2, top: { title: "Reply to Micah about the Firecrawl contract" }, next_meeting: meet("Coffee with Steve", 95, "2:30 PM"), _param: "private" },
  "Brief drop": { ...base, state: "calm", brief_drop: { label: "1:05 PM", minutes: 4 }, open: "/brief" },
  "Offline": { ...base, state: "calm" },
};
(async () => {
  const root = document.getElementById("root");
  for (const [name, p] of Object.entries(S)) {
    const h = document.createElement("h2"); h.textContent = name; root.appendChild(h);
    const row = document.createElement("div"); row.className = "row"; root.appendChild(row);
    const fail = name === "Offline";
    if (fail) await run("medium", p, false); // prime the cache
    const lock = document.createElement("div"); lock.className = "lock"; row.appendChild(lock);
    for (const [f, c] of [["accessoryRectangular","fam-r"],["accessoryCircular","fam-c"]]) { const el = await run(f, p, fail, p._param); el.classList.add(c); lock.appendChild(el); }
    const inl = await run("accessoryInline", p, fail, p._param); inl.classList.add("fam-i"); const il = document.createElement("div"); il.appendChild(inl); lock.appendChild(il);
    const home = document.createElement("div"); home.className = "home"; row.appendChild(home);
    for (const [f, c] of [["small","fam-s"],["medium","fam-m"]]) { const el = await run(f, p, fail, p._param); el.classList.add(c); home.appendChild(el); }
  }
  document.body.dataset.done = 1;
})().catch(e => { document.body.textContent = "ERR " + e.stack; document.body.dataset.done = 1; });
</script></body></html>`;
fs.writeFileSync(process.argv[3], html);
