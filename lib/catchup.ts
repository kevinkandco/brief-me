/**
 * "Catch me up" (Paper Pa21, Dec 22): the words shared by the Away screen and the brief it opens.
 * Client-safe: no database here.
 */
const TZ = "America/Los_Angeles";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });

/** When the time away started, as you'd say it: "9:13", or "Monday" / "Dec 12" once it's been more than a day. */
export function sinceShort(start: Date | string, now = Date.now()) {
  const d = new Date(start);
  const hours = (now - d.getTime()) / 3600_000;
  if (hours < 24) return clock(d).replace(/ [AP]M$/, "");
  return hours < 6 * 24 ? d.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
}

/** The same, for a full sentence: "9:13 AM", "9:13 last night", "yesterday at 2:10 PM", "Monday", "Dec 12". */
export function sinceWords(start: Date | string, now = Date.now()) {
  const d = new Date(start);
  if (dayKey(d) === dayKey(new Date(now))) return clock(d);
  if (dayKey(d) === dayKey(new Date(now - 24 * 3600_000))) {
    const h = Number(d.toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: TZ }));
    return h >= 17 ? `${clock(d).replace(/ PM$/, "")} last night` : `yesterday at ${clock(d)}`;
  }
  return sinceShort(d, now);
}

/** The line under the buttons on the Away and Vacation screens. */
export function awayFoot({ mode, startedAt, held, worth, came, noted, now }: { mode: string; startedAt: string; held: number; worth: boolean; came: boolean; noted: number; now?: number }) {
  const since = sinceShort(startedAt, now);
  const ends = mode === "vacation" ? "Catching up ends your vacation." : "Catching up ends Away.";
  const andNoted = noted ? ` You noted ${noted}.` : "";
  if (held) return `I’ve held ${held} ${held === 1 ? "thing" : "things"} since ${since}${noted ? ` and you noted ${noted}` : ""}. ${ends}`;
  if (worth) return `There’s news since ${since}.${andNoted} ${ends}`;
  return `${came ? `Nothing worth catching up on since ${since}.` : `Nothing has come in since ${since}.`}${andNoted}`;
}

/** Away's one line under the button. The timer above it already says since when. */
export function awayLine({ held, worth, came }: { held: number; worth: boolean; came: boolean }) {
  if (held) return `I’ve held ${held} ${held === 1 ? "thing" : "things"}. Catching up ends Away.`;
  if (worth) return "There’s news. Catching up ends Away.";
  return came ? "Nothing worth catching up on yet." : "Nothing has come in yet.";
}
