// Brief Me widget for Scriptable (https://scriptable.app)
// Lock screen: rectangular (main), circular, inline. Home screen: small and medium.
// No counts on purpose: it shows a calm state, the signal tile, and when Brief Me looks next.
// Reads https://brief-me-beige.vercel.app/api/pulse. Tap opens triage when something's worth a look, the brief otherwise.

const BASE = "https://brief-me-beige.vercel.app";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "brief-me-pulse.json");

const GREEN = new Color("#4ADE80");
const BG = new Color("#1B1C1B");
const DIM = new Color("#FFFFFF", 0.28);

async function load() {
  try {
    const req = new Request(BASE + "/api/pulse");
    req.timeoutInterval = 10;
    const d = await req.loadJSON();
    if (typeof d.needs !== "number") throw new Error("bad pulse");
    d._fetched = Date.now();
    fm.writeString(cachePath, JSON.stringify(d));
    return { d, stale: false };
  } catch (e) {
    if (fm.fileExists(cachePath)) return { d: JSON.parse(fm.readString(cachePath)), stale: true };
    return { d: null, stale: true };
  }
}

const hhmm = (v) => {
  const f = new DateFormatter();
  f.useNoDateStyle(); f.useShortTimeStyle();
  return tidy(f.string(new Date(v)));
};
// "6:45 AM" -> "6:45am": small surfaces need every character.
const tidy = (t) => (t || "").replace(/\s?([AaPp])\.?[Mm]\.?/, (_, a) => a.toLowerCase() + "m");

// calm | look | now. Older API versions only had counts.
const stateOf = (d) => !d ? "calm" : d.state || (d.urgent > 0 ? "now" : d.needs > 0 ? "look" : "calm");

// A brief written in the last few hours is a "drop": it takes the widget over until it ages out.
const dropOf = (d, stale) => (d && !stale && d.brief_drop) || null;
// The tile lights for a fresh brief too.
const tileState = (d, stale) => dropOf(d, stale) && stateOf(d) === "calm" ? "look" : stateOf(d);

function headline(d, stale) {
  if (!d) return "Can't reach Brief Me";
  if (dropOf(d, stale)) return "Your brief is in";
  return { calm: "All calm", look: "Worth a look", now: "Needs you now" }[stateOf(d)];
}

// The trust line: when Brief Me last looked and what comes next, said plainly.
function detail(d, stale, short) {
  if (!d) return "Will try again soon";
  if (stale) return `As of ${hhmm(d._fetched)} · offline`;
  const drop = dropOf(d, stale);
  if (drop) return short ? `${drop.minutes} min listen` : `${tidy(drop.label)} · ${drop.minutes} min listen`;
  const L = Object.fromEntries(Object.entries(d.labels || {}).map(([k, v]) => [k, v && tidy(v)]));
  if (d.check_late && L.last_check) return `Last check ${L.last_check} · running late`;
  if (d.away) return L.away_until ? `Away till ${L.away_until} · watching` : "Away · watching";
  const parts = [];
  if (L.next_brief) parts.push(`Brief ${L.next_brief}`);
  if (short && parts.length) return parts[0];
  if (L.last_check) parts.push(`checked ${L.last_check}`);
  else if (L.next_check) parts.push(`next check ${L.next_check}`);
  return parts.join(" · ");
}

// The Brief Me signal tile: a quiet 5x5 grid. When something's worth a look, one dot lights in its glass tile.
function signalTile(size, state, mono, withBg) {
  const c = new DrawContext();
  c.size = new Size(size, size);
  c.opaque = false;
  c.respectScreenScale = true;
  // Logo art is on a 512 grid; crop to the dots (80..432) so the tile fills the image.
  const u = size / 352;
  if (withBg) {
    const bg = new Path();
    bg.addRoundedRect(new Rect(0, 0, size, size), 112 * u, 112 * u);
    c.addPath(bg); c.setFillColor(BG); c.fillPath();
  }
  const lit = state !== "calm";
  const r = 9.5 * u;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (lit && row === 1 && col === 3) continue;
      const x = (48 + col * 64) * u, y = (48 + row * 64) * u;
      c.setFillColor(mono ? new Color("#FFFFFF", 0.38) : DIM);
      c.fillEllipse(new Rect(x - r, y - r, r * 2, r * 2));
    }
  }
  if (lit) {
    const cx = 240 * u, cy = 112 * u;
    if (!mono) {
      // soft glow
      for (let i = 6; i >= 1; i--) {
        const g = (30 + i * 10) * u;
        c.setFillColor(new Color("#4ADE80", state === "now" ? 0.05 : 0.03));
        c.fillEllipse(new Rect(cx - g, cy - g, g * 2, g * 2));
      }
    }
    const tile = new Path();
    tile.addRoundedRect(new Rect(cx - 48 * u, cy - 48 * u, 96 * u, 96 * u), 20 * u, 20 * u);
    c.addPath(tile);
    c.setFillColor(mono ? new Color("#FFFFFF", 0.18) : new Color("#4ADE80", state === "now" ? 0.22 : 0.13));
    c.fillPath();
    c.addPath(tile);
    c.setStrokeColor(mono ? new Color("#FFFFFF", 0.7) : new Color("#FFFFFF", 0.3));
    c.setLineWidth(Math.max(1, 2.5 * u));
    c.strokePath();
    const lr = (state === "now" ? 17 : 15) * u;
    c.setFillColor(mono ? Color.white() : GREEN);
    c.fillEllipse(new Rect(cx - lr, cy - lr, lr * 2, lr * 2));
  }
  return c.getImage();
}

// Heartbeat strip for the day, 6am to 11pm: a mark for each check-in that ran, a line for now, a ring for the next brief.
function heartbeat(w, h, d) {
  const c = new DrawContext();
  c.size = new Size(w, h);
  c.opaque = false;
  c.respectScreenScale = true;
  const start = 6, end = 23;
  const xOf = (t) => {
    const dt = new Date(t);
    const hr = dt.getHours() + dt.getMinutes() / 60;
    return Math.max(0, Math.min(1, (hr - start) / (end - start))) * w;
  };
  const mid = h / 2;
  const base = new Path();
  base.move(new Point(0, mid)); base.addLine(new Point(w, mid));
  c.addPath(base); c.setStrokeColor(new Color("#FFFFFF", 0.15)); c.setLineWidth(1); c.strokePath();
  const today = new Date().toDateString();
  for (const t of (d && d.runs_today) || []) {
    if (new Date(t).toDateString() !== today) continue;
    const x = xOf(t);
    const bar = new Path();
    bar.addRoundedRect(new Rect(x - 1.25, mid - 4, 2.5, 8), 1.25, 1.25);
    c.addPath(bar); c.setFillColor(new Color("#FFFFFF", 0.65)); c.fillPath();
  }
  if (d && d.next_brief && new Date(d.next_brief).toDateString() === today) {
    const x = xOf(d.next_brief);
    c.setStrokeColor(new Color("#FFFFFF", 0.7)); c.setLineWidth(1.25);
    c.strokeEllipse(new Rect(x - 3.5, mid - 3.5, 7, 7));
  }
  const nx = xOf(Date.now());
  const now = new Path();
  now.addRoundedRect(new Rect(nx - 1, 0, 2, h), 1, 1);
  c.addPath(now); c.setFillColor(GREEN); c.fillPath();
  return c.getImage();
}

const tapURL = (d) => BASE + (d && d.open ? d.open : "/");

// ---------- lock screen ----------

function rectangular(wd, d, stale) {
  const row = wd.addStack();
  row.centerAlignContent();
  const img = row.addImage(signalTile(40, tileState(d, stale), true, false));
  img.imageSize = new Size(34, 34);
  row.addSpacer(8);
  const col = row.addStack();
  col.layoutVertically();
  const h = col.addText(headline(d, stale));
  h.font = Font.boldSystemFont(16);
  h.lineLimit = 1; h.minimumScaleFactor = 0.7;
  const t = col.addText(detail(d, stale, true));
  t.font = Font.systemFont(13);
  t.textOpacity = 0.75;
  t.lineLimit = 1; t.minimumScaleFactor = 0.7;
  row.addSpacer();
}

function circular(wd, d, stale) {
  wd.addAccessoryWidgetBackground = true;
  const s = wd.addStack();
  s.addSpacer();
  const img = s.addImage(signalTile(60, tileState(d, stale), true, false));
  img.imageSize = new Size(44, 44);
  s.addSpacer();
}

function inline(wd, d, stale) {
  const L = Object.fromEntries(Object.entries((d && d.labels) || {}).map(([k, v]) => [k, v && tidy(v)]));
  let text = headline(d, stale);
  const drop = dropOf(d, stale);
  if (d && stale) text += " · offline";
  else if (drop) text += ` · ${drop.minutes} min`;
  else if (d && L.next_brief) text += ` · brief ${L.next_brief}`;
  wd.addText(text);
}

// ---------- home screen ----------

function label(stack) {
  const l = stack.addText("BRIEF ME");
  l.font = Font.semiboldMonospacedSystemFont(10);
  l.textColor = new Color("#FFFFFF", 0.45);
}

function small(wd, d, stale) {
  wd.backgroundColor = BG;
  wd.setPadding(12, 14, 14, 14);
  const top = wd.addStack();
  const img = top.addImage(signalTile(140, tileState(d, stale), false, false));
  img.imageSize = new Size(60, 60);
  top.addSpacer();
  wd.addSpacer();
  const h = wd.addText(headline(d, stale));
  h.font = Font.boldSystemFont(18);
  h.textColor = Color.white();
  h.lineLimit = 1; h.minimumScaleFactor = 0.7;
  wd.addSpacer(3);
  const t = wd.addText(detail(d, stale));
  t.font = Font.systemFont(11);
  t.textColor = new Color("#FFFFFF", 0.6);
  t.lineLimit = 2; t.minimumScaleFactor = 0.8;
}

function medium(wd, d, stale) {
  wd.backgroundColor = BG;
  wd.setPadding(12, 12, 12, 16);
  const row = wd.addStack();
  row.centerAlignContent();
  const img = row.addImage(signalTile(240, tileState(d, stale), false, false));
  img.imageSize = new Size(104, 104);
  row.addSpacer(18);
  const col = row.addStack();
  col.layoutVertically();
  label(col);
  col.addSpacer(6);
  const h = col.addText(headline(d, stale));
  h.font = Font.boldSystemFont(22);
  h.textColor = Color.white();
  h.lineLimit = 1; h.minimumScaleFactor = 0.7;
  col.addSpacer(3);
  const t = col.addText(detail(d, stale));
  t.font = Font.systemFont(12);
  t.textColor = new Color("#FFFFFF", 0.6);
  t.lineLimit = 2; t.minimumScaleFactor = 0.8;
  const drop = dropOf(d, stale);
  if (drop) {
    col.addSpacer(10);
    const pill = col.addStack();
    pill.backgroundColor = new Color("#4ADE80", 0.16);
    pill.cornerRadius = 11;
    pill.setPadding(4, 10, 4, 12);
    pill.centerAlignContent();
    const play = pill.addImage(SFSymbol.named("play.fill").image);
    play.imageSize = new Size(10, 10);
    play.tintColor = GREEN;
    pill.addSpacer(5);
    const pt = pill.addText("Listen");
    pt.font = Font.semiboldSystemFont(12);
    pt.textColor = GREEN;
    row.addSpacer();
    return;
  }
  col.addSpacer(12);
  const hb = col.addImage(heartbeat(170, 14, d));
  hb.imageSize = new Size(170, 14);
  col.addSpacer(3);
  const cap = col.addText("Today's check-ins");
  cap.font = Font.systemFont(9);
  cap.textColor = new Color("#FFFFFF", 0.4);
  row.addSpacer();
}

// ---------- capture ----------
// Tell Brief Me something to remember, from wherever you are. Three ways in:
// 1. A widget whose Parameter is "capture": tapping it opens this prompt.
// 2. Run the script in Scriptable (or from a Siri Shortcut) and choose "Tell Brief Me".
// 3. A Shortcut that passes text straight in (Shortcut input) saves it without asking.
// Brief Me reads around it on the next check, files it in your task tool, and brings it back
// at the right moment with a reason. Nothing is sent anywhere.
const SCRIPT = encodeURIComponent(Script.name());
const CAPTURE_URL = `scriptable:///run/${SCRIPT}?capture=1`;

async function sendCapture(text, via) {
  const req = new Request(BASE + "/api/capture");
  req.method = "POST";
  req.headers = { "Content-Type": "application/json" };
  req.body = JSON.stringify({ text, via });
  req.timeoutInterval = 15;
  try { const r = await req.loadJSON(); return r && r.ok ? r.title : null; } catch (e) { return null; }
}

async function promptCapture(via) {
  const a = new Alert();
  a.title = "Tell Brief Me";
  a.message = "Something to remember or do. I'll bring it back at the right time.";
  a.addTextField("e.g. book a dentist cleaning", "");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  if ((await a.presentAlert()) === -1) return;
  const text = a.textFieldValue(0).trim();
  if (!text) return;
  const saved = await sendCapture(text, via);
  const done = new Alert();
  done.title = saved ? "Got it" : "Couldn't save that";
  done.message = saved ? `"${saved}" will come back when it's useful.` : "Check your connection and try again.";
  done.addAction("OK");
  await done.presentAlert();
}

const shortcutText = typeof args.shortcutParameter === "string" ? args.shortcutParameter.trim() : "";
if (!config.runsInWidget && !config.runsInAccessoryWidget && shortcutText) {
  const saved = await sendCapture(shortcutText, "siri");
  Script.setShortcutOutput(saved ? `Got it. I'll bring "${saved}" back at the right time.` : "Brief Me couldn't save that.");
  Script.complete();
  return;
}
if (!config.runsInWidget && !config.runsInAccessoryWidget && args.queryParameters && args.queryParameters.capture) {
  await promptCapture("widget");
  Script.complete();
  return;
}

// ---------- run ----------

const { d, stale } = await load();
const family = config.widgetFamily || "medium";
const wd = new ListWidget();
// A widget with Parameter "capture" opens the "Tell Brief Me" prompt instead.
wd.url = args.widgetParameter === "capture" ? CAPTURE_URL : tapURL(d);
// iOS decides the real cadence; asking for ~10 minutes keeps it close to live.
wd.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);

if (family === "accessoryCircular") circular(wd, d, stale);
else if (family === "accessoryInline") inline(wd, d, stale);
else if (family === "accessoryRectangular") rectangular(wd, d, stale);
else if (family === "small") small(wd, d, stale);
else medium(wd, d, stale);

if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(wd);
} else {
  // Inside Scriptable: tell Brief Me something, or preview the home screen version.
  const pick = new Alert();
  pick.title = "Brief Me";
  pick.addAction("Tell Brief Me something");
  pick.addAction("Preview the widget");
  pick.addCancelAction("Close");
  const choice = await pick.presentSheet();
  if (choice === 0) await promptCapture("widget");
  else if (choice === 1) await wd.presentMedium();
}
Script.complete();
