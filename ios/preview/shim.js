// Minimal Scriptable API shim in the browser, enough to render the Brief Me widget.
class Color { constructor(hex, a = 1) { this.hex = hex; this.a = a; } static white() { return new Color("#FFFFFF"); }
  css() { const h = this.hex.replace("#", ""); const n = parseInt(h, 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${this.a})`; } }
class Size { constructor(w, h) { this.width = w; this.height = h; } }
class Rect { constructor(x, y, w, h) { Object.assign(this, { x, y, w, h }); } }
class Point { constructor(x, y) { this.x = x; this.y = y; } }
class Path { constructor() { this.p = new Path2D(); } addRoundedRect(r, rx) { this.p.roundRect(r.x, r.y, r.w, r.h, rx); } move(pt) { this.p.moveTo(pt.x, pt.y); } addLine(pt) { this.p.lineTo(pt.x, pt.y); } }
class DrawContext {
  set size(s) { this._s = s; this.cv = document.createElement("canvas"); this.cv.width = s.width * 3; this.cv.height = s.height * 3; this.c = this.cv.getContext("2d"); this.c.scale(3, 3); }
  addPath(p) { this.cur = p.p; } setFillColor(c) { this.c.fillStyle = c.css(); } setStrokeColor(c) { this.c.strokeStyle = c.css(); } setLineWidth(w) { this.c.lineWidth = w; }
  fillPath() { this.c.fill(this.cur); } strokePath() { this.c.stroke(this.cur); }
  fillEllipse(r) { this.c.beginPath(); this.c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, 7); this.c.fill(); }
  strokeEllipse(r) { this.c.beginPath(); this.c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, 7); this.c.stroke(); }
  getImage() { return { src: this.cv.toDataURL() }; } }
const Font = { boldSystemFont: (s) => `700 ${s}px -apple-system,system-ui,sans-serif`, systemFont: (s) => `400 ${s}px -apple-system,system-ui,sans-serif`,
  semiboldSystemFont: (s) => `600 ${s}px -apple-system,system-ui,sans-serif`, semiboldMonospacedSystemFont: (s) => `600 ${s}px ui-monospace,Menlo,monospace` };
const SYM = { "play.fill": '<path d="M2 1 L9 5 L2 9Z" fill="white"/>', calendar: '<rect x="1" y="2" width="8" height="7" rx="1.5" fill="none" stroke="white"/><path d="M1 4.5 H9 M3 1 V3 M7 1 V3" stroke="white"/>' };
const SFSymbol = { named: (n) => ({ image: { src: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' + (SYM[n] || SYM["play.fill"]) + '</svg>'), sym: true } }) };
class El { constructor(tag) { this.el = document.createElement(tag); } }
class WImage extends El { constructor(img) { super("img"); this.el.src = img.src; this._img = img; }
  set imageSize(s) { this.el.style.width = s.width + "px"; this.el.style.height = s.height + "px"; }
  set tintColor(c) { if (this._img.sym) { this.el.style.filter = c.hex === "#4ADE80" ? "invert(74%) sepia(60%) saturate(500%) hue-rotate(80deg)" : ""; this.el.style.opacity = c.hex === "#4ADE80" ? 1 : c.a; } } }
class WText extends El { constructor(t) { super("div"); this.el.textContent = t; this.el.style.whiteSpace = "nowrap"; this.el.style.overflow = "hidden"; this.el.style.textOverflow = "ellipsis"; }
  set font(f) { this.el.style.font = f; } set textColor(c) { this.el.style.color = c.css(); } set textOpacity(o) { this.el.style.opacity = o; }
  set lineLimit(n) { if (n > 1) { this.el.style.whiteSpace = "normal"; this.el.style.display = "-webkit-box"; this.el.style.webkitLineClamp = n; this.el.style.webkitBoxOrient = "vertical"; } } set minimumScaleFactor(x) {} }
class Stack extends El { constructor() { super("div"); this.el.style.display = "flex"; this.el.style.flexDirection = "row"; this.el.style.minWidth = 0; }
  layoutVertically() { this.el.style.flexDirection = "column"; this.el.style.alignItems = "flex-start"; } centerAlignContent() { this.el.style.alignItems = "center"; }
  addStack() { const s = new Stack(); this.el.appendChild(s.el); return s; } addText(t) { const x = new WText(t); this.el.appendChild(x.el); return x; }
  addImage(i) { const x = new WImage(i); this.el.appendChild(x.el); return x; }
  addSpacer(n) { const d = document.createElement("div"); if (n == null) d.style.flex = "1"; else { d.style.flex = `0 0 ${n}px`; } this.el.appendChild(d); }
  set backgroundColor(c) { this.el.style.background = c.css(); } set cornerRadius(r) { this.el.style.borderRadius = r + "px"; }
  setPadding(t, l, b, r) { this.el.style.padding = `${t}px ${r}px ${b}px ${l}px`; } }
class ListWidget extends Stack { constructor() { super(); this.layoutVertically(); this.el.className = "w"; } set addAccessoryWidgetBackground(v) { if (v) this.el.classList.add("accbg"); } }
const fmStore = {};
const FileManager = { local: () => ({ joinPath: (a, b) => b, documentsDirectory: () => "", fileExists: (p) => p in fmStore, readString: (p) => fmStore[p], writeString: (p, s) => fmStore[p] = s }) };
class DateFormatter { useNoDateStyle() {} useShortTimeStyle() {} string(d) { return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); } }
