// Brief Me — iPhone lock screen widget for Scriptable (https://scriptable.app)
// Sizes: lock screen rectangular (main), circular and inline. Also works as a home screen small widget.
// Reads https://brief-me-beige.vercel.app/api/pulse. Tap opens triage when something needs you, the brief otherwise.
// icon-color: deep-green; icon-glyph: circle-half-stroke;

const BASE = "https://brief-me-beige.vercel.app";
const CACHE = "brief-me-pulse.json";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), CACHE);

async function load() {
  try {
    const req = new Request(BASE + "/api/pulse");
    req.timeoutInterval = 10;
    const data = await req.loadJSON();
    if (typeof data.needs !== "number") throw new Error("bad pulse");
    data._fetched = Date.now();
    fm.writeString(cachePath, JSON.stringify(data));
    return { data, stale: false };
  } catch (e) {
    if (fm.fileExists(cachePath)) return { data: JSON.parse(fm.readString(cachePath)), stale: true };
    return { data: null, stale: true };
  }
}

const hhmm = (ms) => {
  const df = new DateFormatter();
  df.useNoDateStyle(); df.useShortTimeStyle();
  return df.string(new Date(ms));
};

// One headline, said plainly. Counts are things waiting on you, not things Brief Me did.
function headline(d) {
  if (!d) return "Can't reach Brief Me";
  if (d.needs === 0) return "Nothing needs you";
  const base = `${d.needs} need${d.needs === 1 ? "s" : ""} you`;
  return d.urgent > 0 ? `${base} · ${d.urgent} now` : base;
}

// The trust line: when Brief Me last looked or next will, said honestly.
function detail(d, stale) {
  if (!d) return "Will retry soon";
  if (stale) return `As of ${hhmm(d._fetched)} · offline`;
  const L = d.labels || {};
  if (d.check_late && L.last_check) return `Last check ${L.last_check} · late`;
  if (d.away) return L.away_until ? `Away till ${L.away_until} · watching` : "Away · watching";
  const parts = [];
  if (L.next_check) parts.push(`Check ${L.next_check}`);
  if (L.next_brief) parts.push(`Brief ${L.next_brief}`);
  return parts.join(" · ");
}

function tapURL(d) {
  return BASE + (d && d.open ? d.open : "/");
}

function rectangular(w, d, stale) {
  const top = w.addStack();
  top.centerAlignContent();
  const icon = top.addImage(SFSymbol.named(d && d.needs > 0 ? "circle.lefthalf.filled" : "circle.dashed").image);
  icon.imageSize = new Size(11, 11);
  icon.tintColor = Color.white();
  top.addSpacer(4);
  const label = top.addText("BRIEF ME");
  label.font = Font.semiboldSystemFont(11);
  label.textOpacity = 0.7;

  w.addSpacer(1);
  const h = w.addText(headline(d));
  h.font = Font.boldSystemFont(16);
  h.lineLimit = 1;
  h.minimumScaleFactor = 0.7;

  const t = w.addText(detail(d, stale));
  t.font = Font.systemFont(12);
  t.textOpacity = 0.75;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
}

function circular(w, d) {
  w.addAccessoryWidgetBackground = true;
  const s = w.addStack();
  s.layoutVertically();
  s.centerAlignContent();
  const row = s.addStack(); row.addSpacer();
  if (d && d.needs > 0) {
    const n = row.addText(String(d.needs));
    n.font = Font.boldRoundedSystemFont(22);
  } else {
    const img = row.addImage(SFSymbol.named(d ? "checkmark" : "wifi.slash").image);
    img.imageSize = new Size(18, 18);
    img.tintColor = Color.white();
  }
  row.addSpacer();
  const sub = s.addStack(); sub.addSpacer();
  const l = sub.addText(d && d.needs > 0 ? "need you" : "clear");
  l.font = Font.systemFont(9);
  l.textOpacity = 0.7;
  sub.addSpacer();
}

function inline(w, d, stale) {
  // Inline widgets show one line of text (an SF Symbol may lead).
  const L = (d && d.labels) || {};
  let text = headline(d);
  if (d && !stale && d.needs === 0 && L.next_check) text += ` · check ${L.next_check}`;
  if (stale && d) text += " · offline";
  w.addText(text);
}

function homeSmall(w, d, stale) {
  w.backgroundColor = new Color("#0E1214");
  w.setPadding(14, 14, 14, 14);
  const label = w.addText("BRIEF ME");
  label.font = Font.semiboldSystemFont(11);
  label.textColor = new Color("#7FB8A4");
  w.addSpacer();
  const h = w.addText(headline(d));
  h.font = Font.boldSystemFont(20);
  h.textColor = Color.white();
  h.minimumScaleFactor = 0.6;
  w.addSpacer(4);
  const t = w.addText(detail(d, stale));
  t.font = Font.systemFont(12);
  t.textColor = new Color("#FFFFFF", 0.65);
  t.minimumScaleFactor = 0.6;
}

const { data, stale } = await load();
const family = config.widgetFamily || "accessoryRectangular";
const w = new ListWidget();
w.url = tapURL(data);
// iOS decides the real cadence; ask for ~10 min so the count stays close to live.
w.refreshAfterDate = new Date(Date.now() + 10 * 60 * 1000);

if (family === "accessoryCircular") circular(w, data);
else if (family === "accessoryInline") inline(w, data, stale);
else if (family === "accessoryRectangular") rectangular(w, data, stale);
else homeSmall(w, data, stale);

if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(w);
} else {
  // Running inside Scriptable: preview the lock screen version.
  await w.presentAccessoryRectangular();
}
Script.complete();
