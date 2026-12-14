/** Client-safe parts of lib/places.ts: the types and the one-line labels. */

export type Model = "sonnet" | "opus";

export type Place = {
  id: string;
  name: string;
  /** Words matched against the task's project or channel, the item's topic and its title. */
  match: string[];
  /** "cloud"; "mac" (a Mac running the Brief Me app, see `machine`); or an older Remote Control environment id. */
  runs: string;
  repo: string | null;
  /** Connector names Claude may read; null = all of yours. */
  reads: string[] | null;
  /** runs "mac": which Mac (Machine.id) and the folder Claude starts in. */
  machine?: string | null;
  folder?: string | null;
  /** Sonnet unless set: quick and costs less. Opus for big code changes. */
  model?: Model | null;
  /** runs "mac" and that Mac is off: wait for it (default), or run in the cloud. */
  offline?: "wait" | "cloud" | null;
};
export type Env = { id: string; name: string; kind: string };
/** A Mac running the Brief Me app, as it last reported itself (lib/macjobs.ts). */
export type Machine = { id: string; name: string; folders: { path: string; at: string }[]; seen_at: string; runs: boolean };
export type Places = {
  projects: Place[];
  seen?: { envs: Env[]; connectors: string[]; at: string } | null;
  machines?: Machine[];
};
/** What a hand-off was given: saved on the plan, read by the check-in or the Mac app when it starts. */
export type PlaceUse = {
  id: string | null;
  name: string;
  runs: "cloud" | "mac";
  env_id: string | null;
  env_name: string | null;
  repo: string | null;
  reads: string[] | null;
  from: "project" | "default" | "you";
  /** Runs on a Mac through the Brief Me app: which one, and the folder. env_name is the folder's last part. */
  machine_id?: string | null;
  machine_name?: string | null;
  folder?: string | null;
  model?: Model;
  offline?: "wait" | "cloud";
  /** Set while it waits for an off Mac: since when, and another Mac that's on now. */
  waiting?: { since: string; alt: { id: string; name: string } | null } | null;
};

/** A Mac counts as on when its app checked in within the last 3 minutes (it polls every 20 seconds). */
export const ONLINE_MS = 3 * 60_000;
export const isOnline = (m: Machine | null | undefined, now = Date.now()) => !!m && now - new Date(m.seen_at).getTime() < ONLINE_MS;

/** "/Users/kk/Documents/Coding/sound" → "sound". */
export const baseName = (path: string | null | undefined) => (path ?? "").replace(/\/+$/, "").split("/").pop() || (path ?? "");
/** "/Users/kk/Documents/sound" → "~/Documents/sound". */
export const tildePath = (path: string | null | undefined) => (path ?? "").replace(/^\/Users\/[^/]+/, "~");
/** "Kevin's Mac Studio" → "Mac Studio"; the owner's name adds nothing on his own screen. */
export const macName = (name: string | null | undefined) => (name ?? "Mac").replace(/^.+?[’']s\s+/, "").trim() || "Mac";

/** "Kevins-Mac-Studio:sound:7780" → "sound". */
export const folderOf = (env: Env) => (env.kind === "bridge" ? env.name.split(":")[1] ?? env.name : env.name);

/** Where a project runs, in a word or two: "Cloud", "Mac Studio · sound". */
export const runsLabel = (runs: string, envs: Env[] | undefined, p?: Pick<Place, "machine" | "folder"> | null, machines?: Machine[]) => {
  if (runs === "cloud") return "Cloud";
  if (runs === "mac") {
    const m = machines?.find((x) => x.id === p?.machine);
    return [m ? macName(m.name) : "Mac", p?.folder ? baseName(p.folder) : null].filter(Boolean).join(" · ");
  }
  const e = envs?.find((x) => x.id === runs);
  return e ? `Mac · ${folderOf(e)}` : "Mac folder";
};

export const modelLabel = (m: Model | null | undefined) => (m === "opus" ? "Opus" : "Sonnet");

/** One line for the panel: "The Sound · Mac Studio · sound · Sonnet · no repo". */
export function placeLine(u: PlaceUse) {
  const where = u.runs === "mac" ? (u.machine_id ? `${macName(u.machine_name)} · ${baseName(u.folder)}` : `Mac · ${u.env_name}`) : "Cloud";
  return [u.from === "default" ? null : u.name, where, modelLabel(u.model), u.repo ? u.repo : "no repo", u.reads?.length ? `reads ${u.reads.join(", ")}` : null].filter(Boolean).join(" · ");
}
