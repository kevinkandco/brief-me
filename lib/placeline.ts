/** Client-safe parts of lib/places.ts: the types and the one-line labels. */

export type Place = {
  id: string;
  name: string;
  /** Words matched against the task's project or channel, the item's topic and its title. */
  match: string[];
  /** "cloud", or an environment id (a Mac folder through Remote Control). */
  runs: string;
  repo: string | null;
  /** Connector names Claude may read; null = all of yours. */
  reads: string[] | null;
};
export type Env = { id: string; name: string; kind: string };
export type Places = {
  projects: Place[];
  seen?: { envs: Env[]; connectors: string[]; at: string } | null;
};
/** What a hand-off was given: saved on the plan, read by the check-in when it starts the session. */
export type PlaceUse = {
  id: string | null;
  name: string;
  runs: "cloud" | "mac";
  env_id: string | null;
  env_name: string | null;
  repo: string | null;
  reads: string[] | null;
  from: "project" | "default" | "you";
};

/** "Kevins-Mac-Studio:sound:7780" → "sound". */
export const folderOf = (env: Env) => (env.kind === "bridge" ? env.name.split(":")[1] ?? env.name : env.name);
export const runsLabel = (runs: string, envs: Env[] | undefined) => {
  if (runs === "cloud") return "Cloud";
  const e = envs?.find((x) => x.id === runs);
  return e ? `Mac · ${folderOf(e)}` : "Mac folder";
};

/** One line for the panel: "The Sound · Mac · sound · no repo". */
export function placeLine(u: PlaceUse) {
  return [u.from === "default" ? null : u.name, u.runs === "mac" ? `Mac · ${u.env_name}` : "Cloud", u.repo ? u.repo : "no repo", u.reads?.length ? `reads ${u.reads.join(", ")}` : null].filter(Boolean).join(" · ");
}
