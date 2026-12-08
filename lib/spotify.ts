import { getIntegration, saveIntegration } from "./realtime";
import { sql, USER_ID } from "./db";

/**
 * Optional music for modes, through the user's own Spotify account.
 * Needs SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET in Vercel and a connect in Settings. Until then everything here is a no-op
 * and no screen mentions music.
 * Spotify only lets apps start or pause music on Premium accounts, and only on a device where Spotify is open.
 * Since Feb 2026 a Development Mode app is limited to 5 users, so this is a personal / small beta feature.
 */

export type Choice = { uri: string; name: string; sub: string | null; img?: string | null; count?: number | null };
export type MusicData = {
  refresh_token?: string;
  access_token?: string;
  expires_at?: number;
  focus?: Choice | null;
  away?: Choice | null;
  recent?: (Choice & { n: number })[];
  /** True while music we started is (as far as we know) playing, so ending the mode only pauses what we started. */
  ours?: boolean;
  /** Why the last start didn't play: no device open, or not Premium. */
  problem?: "no_device" | "premium" | null;
  /** The user paused during this session: don't start it again until the next one. */
  paused?: boolean;
  /** Start music by itself when a mode starts. Off by default: the mode screen offers it, one tap to play. */
  auto?: boolean;
};

const SCOPES = "user-modify-playback-state user-read-playback-state playlist-read-private playlist-read-collaborative";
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
  return j as { access_token: string; refresh_token?: string; expires_in: number };
}

export async function exchangeSpotifyCode(code: string) {
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  await saveIntegration("spotify", { refresh_token: t.refresh_token, access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000, problem: null });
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

/** Play a choice. With no active device, wake the first device where Spotify is open. */
async function play(d: MusicData, c: Choice): Promise<"ok" | "no_device" | "premium" | "other"> {
  const body = JSON.stringify({ context_uri: c.uri });
  let r = await api(d, "/me/player/play", { method: "PUT", body });
  if (r.ok) return "ok";
  let why = await reason(r);
  if (why === "no_device") {
    const dv = await api(d, "/me/player/devices").then((x) => x.json()).catch(() => null);
    const dev = (dv?.devices ?? []).find((x: { is_restricted?: boolean }) => !x.is_restricted) as { id: string } | undefined;
    if (!dev) return "no_device";
    r = await api(d, `/me/player/play?device_id=${encodeURIComponent(dev.id)}`, { method: "PUT", body });
    if (r.ok) return "ok";
    why = await reason(r);
  }
  return why;
}

const modeKey = (mode: string) => (mode === "focus" ? "focus" : mode === "away" || mode === "offline" ? "away" : null);

/** A mode started: play its music if one is set; otherwise stop anything we started. Never throws. */
export async function musicStart(mode: string) {
  try {
    const d = await getMusic();
    if (!d) return;
    const k = modeKey(mode);
    const c = k ? d[k] : null;
    if (!c) { await musicStop(); return; }
    // Not automatic: stop anything we started for the last mode and wait for a tap.
    if (!d.auto) { await musicStop(); await saveIntegration("spotify", { ours: false, paused: false, problem: null }); return; }
    const r = await play(d, c);
    const recent = bump(d.recent ?? [], c);
    await saveIntegration("spotify", { ours: r === "ok", problem: r === "ok" || r === "other" ? null : r, paused: false, recent });
  } catch (e) { console.error("spotify start", e); }
}

/** The mode ended: pause, but only if the music is ours. Never throws. */
export async function musicStop() {
  try {
    const d = await getMusic();
    if (!d?.ours) return;
    await api(d, "/me/player/pause", { method: "PUT" }).catch(() => null);
    await saveIntegration("spotify", { ours: false, problem: null, paused: false });
  } catch (e) { console.error("spotify stop", e); }
}

export async function musicPause() {
  const d = await getMusic();
  if (!d) return;
  await api(d, "/me/player/pause", { method: "PUT" }).catch(() => null);
  await saveIntegration("spotify", { ours: false, paused: true, problem: null });
}

/** Play now (resume, retry, or a new pick). A new pick becomes the default for this mode. */
export async function musicPlay(mode: string, pick?: Choice) {
  const d = await getMusic();
  if (!d) return;
  const k = modeKey(mode) ?? "focus";
  const c = pick ?? d[k];
  if (!c) return;
  const r = await play(d, c);
  await saveIntegration("spotify", { ...(pick ? { [k]: pick, recent: bump(d.recent ?? [], pick) } : {}), ours: r === "ok", paused: false, problem: r === "ok" || r === "other" ? null : r });
}

export async function setAuto(on: boolean) {
  await saveIntegration("spotify", { auto: on });
}

export async function setDefault(which: "focus" | "away", c: Choice | null) {
  await saveIntegration("spotify", { [which]: c });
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
    const r = await api(d, "/me/player");
    const j = r.status === 200 ? await r.json().catch(() => null) : null;
    const playing = !!j?.is_playing && (!j?.context?.uri || j.context.uri === c.uri);
    return { choice: c, state: playing ? "playing" : "paused", device: j?.device?.name ?? null, recent };
  } catch { return null; }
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

/** Search playlists and albums (Spotify caps a search at 10 per type). */
export async function searchMusic(q: string): Promise<Choice[]> {
  const d = await getMusic();
  if (!d || !q.trim()) return [];
  const r = await api(d, `/search?type=playlist,album&limit=5&q=${encodeURIComponent(q.trim())}`).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const albums = (j?.albums?.items ?? []).filter(Boolean).map((a: { uri: string; name: string; images?: Img; artists?: { name: string }[] }) => ({ uri: a.uri, name: a.name, sub: `Album · ${a.artists?.[0]?.name ?? ""}`.trim(), img: art(a.images) }));
  const lists = (j?.playlists?.items ?? []).filter(Boolean).map((p: { uri: string; name: string; images?: Img; owner?: { display_name?: string } }) => ({ uri: p.uri, name: p.name, sub: `Playlist${p.owner?.display_name ? ` · ${p.owner.display_name}` : ""}`, img: art(p.images) }));
  // Interleave so both kinds show near the top.
  const mixed: Choice[] = [];
  for (let i = 0; i < 5; i++) { if (lists[i]) mixed.push(lists[i]); if (albums[i]) mixed.push(albums[i]); }
  return mixed;
}
