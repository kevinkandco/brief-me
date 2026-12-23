import { getIntegration, saveIntegration } from "./realtime";
import { sql, USER_ID } from "./db";
import { kindOf, type Kind } from "./musickind";

/**
 * Optional music for modes, through the user's own Spotify account.
 * Needs SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET in Vercel and a connect in Settings. Until then everything here is a no-op
 * and no screen mentions music.
 * Spotify only lets apps start or pause music on Premium accounts, and only on a device where Spotify is open.
 * Since Feb 2026 a Development Mode app is limited to 5 users, so this is a personal / small beta feature.
 */

export type Choice = { uri: string; name: string; sub: string | null; img?: string | null; count?: number | null };
/** What a playlist can be set for. Reading and triage aren't modes: they can happen inside Focus or Away, or with no mode on. */
export type Side = "reading" | "triage";
export type MusicKey = "focus" | "away" | Side;
/** Where the mode's music was when reading or triage took over, so it comes back at the same song. */
type Back = { key: "focus" | "away"; track: string | null; ms: number };
export type MusicData = {
  refresh_token?: string;
  access_token?: string;
  expires_at?: number;
  focus?: Choice | null;
  away?: Choice | null;
  /** Null = reading keeps whatever the mode plays. */
  reading?: Choice | null;
  /** Null = triage keeps whatever the mode plays, or uses the Focus playlist when no mode is on. */
  triage?: Choice | null;
  /** What triage is playing, since it may have borrowed another playlist. */
  borrowed?: Choice | null;
  /** Whose playlist we started last. */
  playing?: MusicKey | null;
  back?: Back | null;
  /** Reading or triaging on the side of a mode, not a reading block: the mode ending doesn't cut the music off midway. */
  aside?: boolean;
  recent?: (Choice & { n: number })[];
  /** True while music we started is (as far as we know) playing, so ending the mode only pauses what we started. */
  ours?: boolean;
  /** Why the last start didn't play: no device open, or not Premium. */
  problem?: "no_device" | "premium" | null;
  /** The user paused during this session: don't start it again until the next one. */
  paused?: boolean;
  /** Start music by itself when a mode starts. Off by default: the mode screen offers it, one tap to play. */
  auto?: boolean;
  /** What you allowed when you connected. Connections from before Dec 22 don't have it, and can't see saved albums. */
  scope?: string;
  /** Spotify's repeat setting from before an album made us change it. Null = nothing to put back. */
  repeat_was?: Repeat | null;
  /** The volume is being turned down or up right now, or was when we lost track of it: what to put it back to. */
  fade?: Fade | null;
};
/** `level` is the last volume we set, `vol` yours. `back` is the spot the mode's music is on its way back to. */
type Fade = { id: string; device: string; vol: number; level: number; at: number; back?: Back | null };
type Repeat = "off" | "track" | "context";

const SCOPES = "user-modify-playback-state user-read-playback-state playlist-read-private playlist-read-collaborative user-library-read";
const base = () => process.env.PUBLIC_BASE_URL || "https://hey.brief-me.app";
export const redirectUri = () => `${base()}/api/spotify/callback`;
export const spotifyReady = () => !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);

export function spotifyAuthUrl(state: string) {
  const q = new URLSearchParams({ response_type: "code", client_id: process.env.SPOTIFY_CLIENT_ID!, scope: SCOPES, redirect_uri: redirectUri(), state });
  return `https://accounts.spotify.com/authorize?${q}`;
}

async function token(body: Record<string, string>) {
  const auth = Buffer.from(`${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`).toString("base64");
  const r = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.access_token) throw new Error(j?.error_description || j?.error || `token ${r.status}`);
  return j as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}

export async function exchangeSpotifyCode(code: string) {
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  await saveIntegration("spotify", { refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000, scope: t.scope ?? SCOPES, problem: null });
}

export async function getMusic(): Promise<MusicData | null> {
  if (!spotifyReady()) return null;
  const d = await getIntegration<MusicData>("spotify").catch(() => null);
  return d?.refresh_token ? d : null;
}

export async function disconnectSpotify() {
  await sql()`delete from integrations where user_id = ${USER_ID} and provider = 'spotify'`;
}

async function accessToken(d: MusicData) {
  if (d.access_token && (d.expires_at ?? 0) > Date.now() + 60_000) return d.access_token;
  const t = await token({ grant_type: "refresh_token", refresh_token: d.refresh_token! });
  await saveIntegration("spotify", { access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000, ...(t.refresh_token ? { refresh_token: t.refresh_token } : {}) });
  return t.access_token;
}

async function api(d: MusicData, path: string, init: RequestInit = {}) {
  const at = await accessToken(d);
  return fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${at}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(6000),
  });
}

async function reason(r: Response): Promise<"no_device" | "premium" | "other"> {
  const j = await r.json().catch(() => null);
  const why = String(j?.error?.reason ?? "");
  if (r.status === 404 || why === "NO_ACTIVE_DEVICE") return "no_device";
  if (why === "PREMIUM_REQUIRED") return "premium";
  return "other";
}

/** Play a choice at once, and keep an album going round. */
async function play(d: MusicData, c: Choice, at?: Back | null) {
  const f = await release(d);
  const r = await start(d, c, at);
  await restore(d, f);
  if (r === "ok") await loop(d, c);
  return r;
}

type Device = { id: string | null; type?: string; is_active?: boolean; is_restricted?: boolean };
/** Devices that are yours alone, best first. Only these may be woken: a TV or speaker in the room is a surprise. */
const OWN = ["computer", "smartphone", "tablet"];
const SCREENS = ["tv", "stb", "castvideo", "gameconsole"];
const typeOf = (x: Device) => String(x.type ?? "").toLowerCase();

/**
 * Where to play. Spotify lists every TV and speaker on your network, in no useful order, and a TV can stay "active" long
 * after it went quiet. So: wherever you're already listening, else your computer or phone, and never a TV that's silent.
 */
async function target(d: MusicData): Promise<{ id: string | null } | "no_device" | "other"> {
  const r = await api(d, "/me/player/devices").catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  if (!j) return "other";
  const list = ((j.devices ?? []) as Device[]).filter((x) => !x.is_restricted);
  const active = list.find((x) => x.is_active);
  if (active && (!SCREENS.includes(typeOf(active)) || (await player(d))?.is_playing)) return { id: active.id };
  const own = OWN.flatMap((t) => list.filter((x) => x.id && typeOf(x) === t))[0];
  return own ? { id: own.id } : "no_device";
}

/** Tell Spotify to play on the right device. No body = go on with what was paused. */
async function put(d: MusicData, body?: string): Promise<"ok" | "no_device" | "premium" | "other"> {
  const t = await target(d);
  if (typeof t === "string") return t;
  const r = await api(d, `/me/player/play${t.id ? `?device_id=${encodeURIComponent(t.id)}` : ""}`, { method: "PUT", ...(body ? { body } : {}) });
  return r.ok ? "ok" : reason(r);
}

const start = (d: MusicData, c: Choice, at?: Back | null) =>
  put(d, JSON.stringify({ context_uri: c.uri, ...(at?.track ? { offset: { uri: at.track }, position_ms: at.ms } : {}) }));

const modeKey = (mode: string) => (mode === "focus" ? "focus" : mode === "away" || mode === "offline" ? "away" : null);

type Player = { is_playing?: boolean; repeat_state?: Repeat; progress_ms?: number | null; item?: { uri?: string } | null; context?: { uri?: string } | null; device?: { id?: string | null; name?: string; supports_volume?: boolean; volume_percent?: number | null } | null };
/** What Spotify is doing now. Null = nothing open, or it couldn't say. */
async function player(d: MusicData): Promise<Player | null> {
  const r = await api(d, "/me/player").catch(() => null);
  return r?.status === 200 ? ((await r.json().catch(() => null)) as Player | null) : null;
}
/** Playing, and it's this choice. Spotify leaves the context out for some playlists; then we go by what we started. */
const isOn = (p: Player | null, c: Choice | null | undefined) => !!p?.is_playing && (!p.context?.uri || p.context.uri === c?.uri);

/** Mid-fade Spotify can still be on the last playlist, so what we saved is what counts. */
const fading = (d: MusicData) => !!d.fade && Date.now() - d.fade.at < 12_000;
/** The mode's song and how far in it is, to come back to. */
const spot = (d: MusicData, p: Player | null, key: "focus" | "away"): Back =>
  fading(d) && p?.context?.uri !== d[key]?.uri ? { key, track: d.fade?.back?.track ?? null, ms: d.fade?.back?.ms ?? 0 } : { key, track: p?.item?.uri ?? null, ms: p?.progress_ms ?? 0 };

const setRepeat = async (d: MusicData, state: Repeat) => !!(await api(d, `/me/player/repeat?state=${state}`, { method: "PUT" }).catch(() => null))?.ok;

/**
 * An album is short, and when it ends Spotify can go on to music you didn't pick, which we'd then take for yours and
 * leave playing. So an album repeats, and your own repeat setting comes back with the next playlist or when it stops.
 */
async function loop(d: MusicData, c: Choice) {
  if (kindOf(c) !== "album") { await unloop(d); return; }
  const now = (await player(d))?.repeat_state;
  if (!now || now === "context" || !(await setRepeat(d, "context"))) return;
  d.repeat_was = now;
  await saveIntegration("spotify", { repeat_was: now });
}

/** Put your repeat setting back, unless you've changed it since. Call it before pausing, while the device is still active. */
async function unloop(d: MusicData) {
  if (!d.repeat_was) return;
  const now = (await player(d))?.repeat_state;
  // Nothing open to ask: try again next time.
  if (!now || (now === "context" && !(await setRepeat(d, d.repeat_was)))) return;
  d.repeat_was = null;
  await saveIntegration("spotify", { repeat_was: null });
}

// ---- Fading --------------------------------------------------------------------------------------------------------------
// Going from one mode to another turns the music down before it stops or changes, and the next playlist comes up from quiet.
// Spotify has no fade, so we step its volume and put yours back after. Your own taps on play and pause stay instant, and
// so does everything on a device whose volume Spotify can't set (iPhones).

const FADE_MS = 1800, STEP_MS = 250;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const setVolume = async (d: MusicData, device: string, v: number) =>
  !!(await api(d, `/me/player/volume?volume_percent=${v}&device_id=${encodeURIComponent(device)}`, { method: "PUT" }).catch(() => null))?.ok;

/** Save only while this fade is still the one going on. False = something newer took over, so leave the music alone. */
async function saveIf(f: Fade, patch: Partial<MusicData>) {
  const rows = await sql()`
    update integrations set data = data || ${sql().json(patch as never)}, updated_at = now()
    where user_id = ${USER_ID} and provider = 'spotify' and data->'fade'->>'id' = ${f.id} returning 1`;
  return rows.length > 0;
}

/** Step the volume to a level. By the clock, so a slow answer means fewer steps, not a longer fade. */
async function glide(d: MusicData, f: Fade, to: number) {
  const from = f.level, t0 = Date.now() - STEP_MS;
  for (;;) {
    const at = Date.now(), t = Math.min(1, (at - t0) / FADE_MS);
    f.level = Math.round(from + (to - from) * t);
    if (!(await saveIf(f, { fade: f }))) return false;
    await setVolume(d, f.device, f.level);
    if (t >= 1) return true;
    await wait(Math.max(0, STEP_MS - (Date.now() - at)));
  }
}

/** Stop a fade that's going on. Follow with restore() once the music has changed or stopped, so it never jumps up first. */
async function release(d: MusicData): Promise<Fade | null> {
  const f = d.fade ?? null;
  if (f) { d.fade = null; await saveIntegration("spotify", { fade: null }); }
  return f;
}

/** Put your volume back. If Spotify won't take it now, remember it for next time. */
async function restore(d: MusicData, f: Fade | null) {
  if (!f) return;
  if (Date.now() - f.at > 12_000) {
    // Left over from before: only if it's still where we left it.
    const dev = (await player(d))?.device;
    if (dev?.id === f.device && Math.abs((dev.volume_percent ?? f.level) - f.level) > 3) return;
  }
  for (let i = 0; i < 3; i++) {
    if (await setVolume(d, f.device, f.vol)) return;
    await wait(600);
  }
  const now = await getMusic();
  if (now && !now.fade) await saveIntegration("spotify", { fade: { ...f, at: 0 } });
}

/** Pause at once. */
async function hush(d: MusicData) {
  const f = await release(d);
  await unloop(d);
  await api(d, "/me/player/pause", { method: "PUT" }).catch(() => null);
  if (f) { await wait(300); await restore(d, f); }
}

/** What to fade into. If it won't start, `failed` is saved, and the old music stops or comes back up. */
type Next = { c: Choice; at?: Back | null; failed: (r: "no_device" | "premium" | "other") => Partial<MusicData>; stop: boolean };

/**
 * Turn down what's playing, then pause it or go on with the next choice. It runs on after this returns, so no screen waits
 * for it: save the new state as if it's done. False = can't fade here, nothing was changed.
 */
async function fade(d: MusicData, p: Player | null, next: Next | null): Promise<boolean> {
  const dev = p?.device;
  if (!p?.is_playing || !dev?.id || dev.supports_volume === false || dev.volume_percent == null) return false;
  const old = d.fade?.device === dev.id && (fading(d) || Math.abs(dev.volume_percent - d.fade.level) <= 3) ? d.fade : null;
  const f: Fade = { id: crypto.randomUUID(), device: dev.id, vol: old?.vol ?? dev.volume_percent, level: old?.level ?? dev.volume_percent, at: Date.now(), back: next?.at ?? null };
  if (f.vol < 3) return false;
  // The first small step also tells whether this device takes it.
  const first = Math.round(f.level * 0.9);
  if (!(await setVolume(d, f.device, first))) return false;
  f.level = first;
  d.fade = f;
  await saveIntegration("spotify", { fade: f });

  const run = async () => {
    if (next && p.context?.uri === next.c.uri) {
      // Turned back before the last switch got anywhere: this is already the right music.
      if (await glide(d, f, f.vol)) await saveIf(f, { fade: null });
      return;
    }
    if (!(await glide(d, f, 0))) return;
    if (!next) {
      await unloop(d);
      if (!(await saveIf(f, { fade: f }))) return;
      await api(d, "/me/player/pause", { method: "PUT" }).catch(() => null);
      await wait(300);
      if (await saveIf(f, { fade: null })) await restore(d, f);
      return;
    }
    let r = await start(d, next.c, next.at);
    // A song that isn't in the playlist any more: start the playlist instead.
    if (r === "other" && next.at?.track) r = await start(d, next.c);
    if (!(await saveIf(f, r === "ok" ? { fade: f } : { fade: f, ...next.failed(r) }))) {
      // You stopped the music just as this started it.
      const now = await getMusic();
      if (r === "ok" && now && !now.ours && !now.fade) await api(d, "/me/player/pause", { method: "PUT" }).catch(() => null);
      return;
    }
    if (r !== "ok" && next.stop) { await hush(d); return; }
    if (await glide(d, f, f.vol)) await saveIf(f, { fade: null });
    if (r === "ok") await loop(d, next.c);
  };
  const going = run().catch((e) => console.error("spotify fade", e));
  // Starts now; this only keeps the server up until it's done, after the page has been sent.
  try { (await import("next/server")).after(going); } catch { await going; }
  return true;
}

/** The choice we last started for this key. */
const started = (d: MusicData, k: MusicKey | null | undefined): Choice | null => (!k ? null : k === "triage" ? d.borrowed ?? d.triage ?? d.focus ?? null : d[k] ?? null);

/** A mode started: play its music if one is set; otherwise stop anything we started. Never throws. */
export async function musicStart(mode: string, reading = false) {
  try {
    const d = await getMusic();
    if (!d) return;
    const k: MusicKey | null = reading && d.reading ? "reading" : modeKey(mode);
    const c = k ? d[k] : null;
    if (!c) { await musicStop(); return; }
    const failed: Next["failed"] = (r) => ({ ours: false, problem: r === "other" ? null : r });
    const p = d.auto || (d.ours && d.playing === "triage") ? await player(d) : null;
    // Straight from triage into Focus with music on: the Focus playlist takes over, or simply plays on if it's the same one.
    if (k === "focus" && d.ours && d.playing === "triage" && (isOn(p, started(d, "triage")) || fading(d))) {
      const r = started(d, "triage")?.uri === c.uri || (await fade(d, p, { c, failed, stop: true })) ? "ok" : await play(d, c);
      if (r === "ok") { await saveIntegration("spotify", { ours: true, problem: null, paused: false, playing: "focus", back: null, aside: false }); return; }
    }
    // Not automatic: stop anything we started for the last mode and wait for a tap.
    if (!d.auto) { await musicStop(); await saveIntegration("spotify", { ours: false, paused: false, problem: null, playing: null, back: null, aside: false }); return; }
    const r = (await fade(d, p, { c, failed, stop: true })) ? "ok" : await play(d, c);
    const recent = bump(d.recent ?? [], c);
    await saveIntegration("spotify", { ours: r === "ok", problem: r === "ok" || r === "other" ? null : r, paused: false, recent, playing: k, back: null, aside: false });
  } catch (e) { console.error("spotify start", e); }
}

/**
 * The mode ended: fade out and pause, but only if the music is ours. Never throws.
 * When Away runs out while you're reading or triaging, that music plays on, and there's no mode music to go back to.
 */
export async function musicStop(expired = false) {
  try {
    const d = await getMusic();
    if (!d) return;
    if (expired && (d.playing === "reading" || d.playing === "triage") && d.aside) { await saveIntegration("spotify", { back: null }); return; }
    if (!d.ours) { if (d.playing || d.back) await saveIntegration("spotify", { playing: null, back: null, aside: false }); return; }
    // Something you put on yourself since then keeps playing.
    const p = await player(d);
    if (d.playing && p?.is_playing && !fading(d) && !isOn(p, started(d, d.playing))) await unloop(d);
    else if (!(await fade(d, p, null))) await hush(d);
    await saveIntegration("spotify", { ours: false, problem: null, paused: false, playing: null, back: null, aside: false });
  } catch (e) { console.error("spotify stop", e); }
}

export async function musicPause() {
  const d = await getMusic();
  if (!d) return;
  // Saved first, so a fade that's just starting the next playlist sees it.
  await saveIntegration("spotify", { ours: false, paused: true, problem: null });
  await hush(d);
}

/** Play now (resume, retry, or a new pick). A new pick becomes the default for this mode. */
export async function musicPlay(mode: string, pick?: Choice, borrow?: Choice | null) {
  const d = await getMusic();
  if (!d) return;
  const k: MusicKey = mode === "reading" || mode === "triage" ? mode : modeKey(mode) ?? "focus";
  const c = pick ?? borrow ?? d[k];
  if (!c) return;
  // Unpausing goes on with the song you paused, not from the top.
  const p = !pick && (d.paused || fading(d)) ? await player(d) : null;
  const same = p?.context?.uri === c.uri;
  // Caught it fading out: it only has to come back up.
  const f = same ? await release(d) : null;
  const again = p && same ? (p.is_playing && f ? "ok" : !p.is_playing ? await put(d).catch(() => null) : null) : null;
  await restore(d, f);
  if (again === "ok") await loop(d, c);
  const r = again === "ok" ? "ok" : await play(d, c);
  await saveIntegration("spotify", { ...(pick ? { [k]: pick, recent: bump(d.recent ?? [], pick) } : {}), ours: r === "ok", paused: false, problem: r === "ok" || r === "other" ? null : r, playing: k, ...(k === "triage" ? { borrowed: c } : {}), ...(k === "reading" || k === "triage" ? {} : { back: null, aside: false }) });
}

export async function setAuto(on: boolean) {
  await saveIntegration("spotify", { auto: on });
}

export async function setDefault(which: MusicKey, c: Choice | null) {
  await saveIntegration("spotify", { [which]: c });
}

/** A pick as the browser sent it, checked. */
export function cleanChoice(c: unknown): Choice | null {
  const x = c as Record<string, unknown> | null;
  if (!x || typeof x.uri !== "string" || !x.uri.startsWith("spotify:")) return null;
  const img = typeof x.img === "string" && x.img.startsWith("https://") ? x.img : null;
  return { uri: x.uri, name: String(x.name ?? "").slice(0, 120), sub: x.sub ? String(x.sub).slice(0, 120) : null, img, count: typeof x.count === "number" ? x.count : null };
}

function bump(list: (Choice & { n: number })[], c: Choice) {
  const hit = list.find((x) => x.uri === c.uri);
  const next = hit ? list.map((x) => (x.uri === c.uri ? { ...x, ...c, n: x.n + 1 } : x)) : [...list, { ...c, n: 1 }];
  return next.sort((a, b) => b.n - a.n).slice(0, 8);
}

export type Now = { choice: Choice; state: "playing" | "paused" | "no_device" | "premium"; device: string | null; recent: (Choice & { n: number })[] };

/** What the mode screen shows. Null = say nothing about music. */
export async function musicNow(mode: string): Promise<Now | null> {
  try {
    const d = await getMusic();
    const k = d ? modeKey(mode) : null;
    const c = d && k ? d[k] : null;
    if (!d || !c) return null;
    const recent = d.recent ?? [];
    if (d.problem) return { choice: c, state: d.problem, device: null, recent };
    if (d.paused || !d.ours) return { choice: c, state: "paused", device: null, recent };
    // Reading or triage took over from this mode (say its tab was closed): this one isn't playing.
    if (d.playing && d.playing !== k && started(d, d.playing)?.uri !== c.uri) return { choice: c, state: "paused", device: null, recent };
    const p = await player(d);
    return { choice: c, state: fading(d) || isOn(p, c) ? "playing" : "paused", device: p?.device?.name ?? null, recent };
  } catch { return null; }
}

// ---- Reading and triage --------------------------------------------------------------------------------------------------

/** What plays on this side, and whose playlist that is. With none of its own it goes along with the mode. */
function sideChoice(d: MusicData, side: Side, mode: string | null): { key: MusicKey; c: Choice } | null {
  const own = d[side];
  if (own) return { key: side, c: own };
  const m = mode ? modeKey(mode) : null;
  // Triage always counts as triage, so it goes quiet when you leave; reading hands the button to the mode's own music.
  const c = (m ? d[m] : null) ?? (side === "triage" ? d.focus : null);
  return c ? { key: side === "triage" ? "triage" : m!, c } : null;
}

/** The music line as saved, without asking Spotify, so opening an article or triage never waits for it. */
export async function sideMusic(side: Side, mode: string | null): Promise<Now | null> {
  const d = await getMusic().catch(() => null);
  const s = d ? sideChoice(d, side, mode) : null;
  if (!d || !s) return null;
  const on = !!d.ours && (!d.playing || d.playing === s.key || started(d, d.playing)?.uri === s.c.uri);
  return { choice: s.c, state: d.problem ?? (on ? "playing" : "paused"), device: null, recent: d.recent ?? [] };
}

/** The same line, checked with Spotify. */
async function sideNow(side: Side, mode: string | null): Promise<Now | null> {
  const d = await getMusic();
  const now = await sideMusic(side, mode);
  if (!d || now?.state !== "playing") return now;
  const p = await player(d);
  return { ...now, state: fading(d) || isOn(p, now.choice) ? "playing" : "paused", device: p?.device?.name ?? null };
}

/** The mode whose music is on, or would be. Null while the other side has it. */
const modeMusic = (d: MusicData, mode: string | null): "focus" | "away" | null => {
  const k = d.playing ?? (mode ? modeKey(mode) : null);
  return k === "focus" || k === "away" ? k : null;
};

/**
 * You opened something to read, or started triage. If the mode's music is playing, this side's playlist takes over from
 * it; if it's quiet, it stays quiet until you tap. Going from one item to the next changes nothing.
 */
export async function sideOpen(side: Side, mode: string | null, aside: boolean): Promise<Now | null> {
  const d = await getMusic();
  if (!d) return null;
  const from = modeMusic(d, mode);
  const was = from ? d[from] : null;
  const own = d[side];
  if (own && d.ours && from && was && was.uri !== own.uri) {
    const p = await player(d);
    if (fading(d) || isOn(p, was)) {
      const back = spot(d, p, from);
      const undo: Partial<MusicData> = { playing: d.playing ?? null, borrowed: d.borrowed ?? null, aside: !!d.aside, back: d.back ?? null };
      const r = (await fade(d, p, { c: own, failed: () => undo, stop: false })) ? "ok" : await play(d, own);
      // Couldn't switch: what was playing still is.
      if (r === "ok") await saveIntegration("spotify", { playing: side, borrowed: null, aside, back, ours: true, paused: false, problem: null });
    }
  }
  return sideNow(side, mode);
}

export async function sidePlay(side: Side, mode: string | null, aside: boolean, pick?: Choice): Promise<Now | null> {
  const d = await getMusic();
  // A pick made here is for here.
  const s = d ? (pick ? { key: side as MusicKey, c: pick } : sideChoice(d, side, mode)) : null;
  if (d && s) {
    const from = modeMusic(d, mode);
    // Picking for the first time while the mode's own music plays is a switch too, so that comes back after.
    const p = s.key === side && d.ours && from ? await player(d) : null;
    const back: Back | null = p && from && (fading(d) || isOn(p, d[from])) ? spot(d, p, from) : null;
    await musicPlay(s.key, pick, s.c);
    if (s.key === side) await saveIntegration("spotify", { aside, ...(back ? { back } : {}) });
  }
  return sideNow(side, mode);
}

export async function sidePause(side: Side, mode: string | null): Promise<Now | null> {
  await musicPause();
  return sideMusic(side, mode);
}

/** You stopped reading or triaging: the mode's music comes back where it was, or it goes quiet. Paused stays paused. */
export async function sideClose(side: Side, mode: string | null): Promise<void> {
  const d = await getMusic();
  if (d?.playing !== side) return;
  const done = { playing: null, back: null, aside: false, borrowed: null, problem: null };
  const p = d.ours ? await player(d) : null;
  // Paused here or in Spotify, or you put something else on: leave it.
  if (!d.ours || !(fading(d) || isOn(p, started(d, side)))) { await unloop(d); await saveIntegration("spotify", { ...done, ours: false, paused: true }); return; }
  // Only if that mode is still on: Away may have run out in the meantime.
  const c = d.back && mode && modeKey(mode) === d.back.key ? d[d.back.key] : null;
  if (d.back && c) {
    let r = (await fade(d, p, { c, at: d.back, failed: () => ({ ours: false, paused: true, playing: null }), stop: true })) ? "ok" : await play(d, c, d.back);
    // A song that isn't in the playlist any more: start the playlist instead.
    if (r === "other" && d.back.track) r = await play(d, c);
    if (r === "ok") { await saveIntegration("spotify", { ...done, ours: true, paused: false, playing: d.back.key }); return; }
  }
  if (!(await fade(d, p, null))) await hush(d);
  await saveIntegration("spotify", { ...done, ours: false, paused: true });
}

type Img = { url: string; width?: number | null }[] | null | undefined;
/** The smallest cover that's still at least 64px, for a list row. */
const art = (imgs: Img) => {
  const list = (imgs ?? []).filter(Boolean);
  if (!list.length) return null;
  const ok = list.filter((i) => (i.width ?? 300) >= 64).sort((a, b) => (a.width ?? 300) - (b.width ?? 300));
  return (ok[0] ?? list[0]).url;
};

/** All your playlists (up to 200), with cover and track count. */
export async function myPlaylists(): Promise<Choice[]> {
  const d = await getMusic();
  if (!d) return [];
  const out: Choice[] = [];
  for (let offset = 0; offset < 200; offset += 50) {
    const r = await api(d, `/me/playlists?limit=50&offset=${offset}`).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    const items = (j?.items ?? []).filter(Boolean) as { uri: string; name: string; images?: Img; items?: { total?: number }; tracks?: { total?: number }; owner?: { display_name?: string } }[];
    for (const p of items) out.push({ uri: p.uri, name: p.name, sub: "Playlist", img: art(p.images), count: p.items?.total ?? p.tracks?.total ?? null });
    if (!j?.next) break;
  }
  return out;
}

type Album = { uri: string; name: string; images?: Img; artists?: { name: string }[]; total_tracks?: number };
const album = (a: Album): Choice => ({ uri: a.uri, name: a.name, sub: a.artists?.[0]?.name ? `Album · ${a.artists[0].name}` : "Album", img: art(a.images), count: a.total_tracks ?? null });

/** Albums you've saved (up to 200), newest first. Null = Spotify has to be connected again before we can see them. */
export async function myAlbums(): Promise<Choice[] | null> {
  const d = await getMusic();
  if (!d) return [];
  if (!d.scope?.includes("user-library-read")) return null;
  const out: Choice[] = [];
  for (let offset = 0; offset < 200; offset += 50) {
    const r = await api(d, `/me/albums?limit=50&offset=${offset}`).catch(() => null);
    if (r?.status === 403) return null;
    const j = r?.ok ? await r.json().catch(() => null) : null;
    for (const x of (j?.items ?? []) as ({ album?: Album | null } | null)[]) if (x?.album) out.push(album(x.album));
    if (!j?.next) break;
  }
  return out;
}

/** Search Spotify for one kind (10 is the most it gives per search). */
export async function searchMusic(q: string, kind: Kind): Promise<Choice[]> {
  const d = await getMusic();
  if (!d || !q.trim()) return [];
  const r = await api(d, `/search?type=${kind}&limit=10&q=${encodeURIComponent(q.trim())}`).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  if (kind === "album") return ((j?.albums?.items ?? []) as (Album | null)[]).filter((a): a is Album => !!a).map(album);
  return (j?.playlists?.items ?? []).filter(Boolean).map((p: { uri: string; name: string; images?: Img; owner?: { display_name?: string } }) => ({ uri: p.uri, name: p.name, sub: `Playlist${p.owner?.display_name ? ` · ${p.owner.display_name}` : ""}`, img: art(p.images) }));
}
