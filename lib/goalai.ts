import type { Goal, GoalPlan, Rhythm } from "./goals";
import { everyWords, isPic, picFor, PICS, rhythmOf } from "./goalline";

/**
 * The few things about a goal Claude helps word: results you could check, the when + if plan, this week's outcome with
 * one or two small steps, and a smaller version of a step that keeps moving. Every one has a plain fallback, so a goal
 * can be set up and worked on with no model at all.
 */
const RULES = `Write for the person in plain, short, everyday words. No em dashes, no arrows, no hype, no emoji, no jargon like "milestone" or "OKR". Only use facts you were given: never invent people, numbers they didn't say, or things they own. Answer with JSON only, no other text.`;

async function json<T>(system: string, user: string, max = 700): Promise<T | null> {
  const { askFast, canWriteNow } = await import("./reply");
  if (!canWriteNow()) return null;
  try {
    const ctl = new Promise<null>((r) => setTimeout(() => r(null), 25_000));
    const r = await Promise.race([askFast({ max_tokens: max, system: `${system}\n\n${RULES}`, messages: [{ role: "user", content: user }] }), ctl]);
    if (!r) return null;
    const text = r.msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
    const m = text.match(/[[{][\s\S]*[\]}]/);
    return m ? (JSON.parse(m[0]) as T) : null;
  } catch (e) { console.error("goalai", (e as Error)?.message?.slice(0, 200)); return null; }
}
const clean = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s*[\u2014\u2013]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, n) : "");
const today = () => new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" });

/** Two or three results that would show it worked, each with a date, and whether Brief Me could count it. */
export async function suggestResults(said: string): Promise<{ text: string; by: string | null; count: boolean }[]> {
  const r = await json<{ text?: string; by?: string; count?: boolean }[]>(
    `Someone told you a goal and why it matters. Suggest 2 or 3 results that would show it worked, the first one small and within about 8 weeks, ideally something another person sees. Each under 9 words, things you can check yes or no. Return [{"text": "...", "by": "Feb 28", "count": true}]. count is true only if finished tasks, calendar events, or documents would show it.`,
    `Today is ${today()}.\nTheir words: ${said.slice(0, 1200)}`, 500);
  return (Array.isArray(r) ? r : []).map((x) => ({ text: clean(x.text, 90), by: clean(x.by, 20) || null, count: !!x.count })).filter((x) => x.text).slice(0, 3);
}

/** What a goal is called: short, as he'd say it. */
function plainName(said: string): string {
  const s = said.trim().split(/[.!?\n]|,? because |,? so (?:that )?i /i)[0].replace(/^\s*(i (?:want|would like|'d like|need|plan) to|my goal is(?: to)?|i'd like to|to)\s+/i, "").trim();
  const n = (plainBy(said) && s.replace(/,?\s+(?:by|before)\s+\S.{0,24}$/i, "").trim()) || s || said.trim();
  return (n.length > 60 ? `${n.slice(0, 59).replace(/\s\S*$/, "")}…` : n).replace(/^\w/, (c) => c.toUpperCase());
}
function plainBy(said: string): string | null {
  const m = said.match(/\b(?:by|before|until)\s+((?:the\s+)?(?:end of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{1,2})?|next (?:week|month|year|spring|summer|fall|winter)|the end of (?:the )?year|this year|spring|summer|fall|winter)\b/i);
  return m ? m[1].replace(/^the\s+/i, "").replace(/^\w/, (c) => c.toUpperCase()) : /\bthis year\b/i.test(said) ? "Dec 31" : null;
}

export type PlanDraft = { name: string; why: string | null; by: string | null; plan: GoalPlan };
/** The when and the if, from his own answer to question 3. Nothing here is a commitment: Change edits every word. */
export async function draftPlan(what: string, when: string, results: string[] = []): Promise<PlanDraft> {
  const gets = when.split(/\b(?:but|what gets in the way|gets in the way|usually)\b/i)[1]?.trim() || null;
  const w = when.split(/[.!?\n]/)[0].replace(/^(i could|i can|maybe|probably|in the|on)\s+/i, (m) => (/^(in the|on)/i.test(m) ? m : "")).trim();
  const fall: PlanDraft = {
    name: plainName(what), why: what.match(/because\s+(.+)/i)?.[1]?.trim() ?? null, by: plainBy(what),
    plan: { minutes: 17, days: 5, when: w || null, gets, from: when.slice(0, 600), text: w ? `${/^(when|after|before|in|on|at|during|every)\b/i.test(w) ? w.replace(/^\w/, (c) => c.toUpperCase()) : `When it's ${w}`}, I work on it for 17 minutes. If something takes that time, I use the next gap that day.` : "I work on it for 17 minutes in the first open gap of the day. If a meeting takes that time, I use the next one." },
  };
  const r = await json<{ name?: string; why?: string; by?: string; text?: string; minutes?: number; days?: number; when?: string; gets?: string }>(
    `Turn someone's own words about a goal into a short name and one plan made of two sentences: when + what + how long, then what happens if the usual obstacle comes up. Example: "When I finish my coffee, I write for 17 minutes. If a meeting takes that time, I use the next gap before noon." First person. Use their own cue and obstacle. Default 17 minutes, 5 days a week, unless they said otherwise or the goal is a day-long or evening habit. Return {"name": "Write a book", "why": "their reason in their own words, or empty", "by": "Dec 31 or empty if they gave no date", "text": "the two sentences", "minutes": 17, "days": 5, "when": "after coffee", "gets": "early meetings"}.`,
    `Today is ${today()}.\nWhat they want and why: ${what.slice(0, 1200)}\n${results.length ? `They'll know it worked when: ${results.join("; ")}\n` : ""}When they could work on it and what gets in the way: ${when.slice(0, 800) || "they didn't say"}`, 500);
  if (!r) return fall;
  const minutes = Math.round(Number(r.minutes)), days = Math.round(Number(r.days));
  return {
    name: clean(r.name, 60) || fall.name, why: clean(r.why, 300) || fall.why, by: clean(r.by, 20) || fall.by,
    plan: { text: clean(r.text, 300) || fall.plan.text, minutes: minutes >= 5 && minutes <= 240 ? minutes : 17, days: days >= 1 && days <= 7 ? days : 5, when: clean(r.when, 80) || fall.plan.when, gets: clean(r.gets, 120) || gets, from: when.slice(0, 600) },
  };
}

const KEPT: Record<string, string[]> = { weights: ["workout", "gym", "strength", "lifting", "run", "yoga"], run: ["run", "running"], book: ["reading", "read"], moon: [], learn: ["lesson", "class"] };
const PLAIN = new Set(["better", "more", "play", "stay", "keep", "every", "week", "day", "night", "times", "twice", "once", "get", "regularly", "often", "practice", "spend", "time", "with", "the", "and", "want", "fit", "read", "books", "feel", "good", "great", "habit", "a", "an", "at", "to", "of", "in", "on", "my", "up"]);
/** Calendar words that would count toward it, guessed from its name. */
export function plainWords(name: string): string[] {
  const own = name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PLAIN.has(w));
  // "Stay fit" takes any workout. "Yoga" means yoga, so the gym doesn't count for it.
  const pic = picFor(name), broad = pic !== "weights" || !own.length || /\b(fitness|exercise|work ?outs?)\b/i.test(name);
  return [...new Set([...own, ...(broad ? KEPT[pic] ?? [] : [])])].slice(0, 6);
}
export type KeepDraft = { name: string; why: string | null; icon: string; plan: GoalPlan; rhythm: Rhythm };
/** Something to keep up: how often is enough, when it usually happens, and what on the calendar counts. */
export async function draftKeep(what: string, often: string, when: string): Promise<KeepDraft> {
  const r0 = rhythmOf(often) ?? rhythmOf(what) ?? { times: 2, unit: "times" as const };
  const name0 = plainName(what).replace(/,?\s+(?:once|twice|(?:two|three|four|five|six|\d) (?:times|days|nights)|every (?:day|night|week)).*$/i, "") || plainName(what);
  const w = when.split(/[.!?\n]/)[0].trim(), gets = when.split(/[.!?\n]/).slice(1).join(". ").trim() || null;
  const long = /weights|racket|run|people/.test(picFor(name0)) ? (picFor(name0) === "racket" ? 60 : 45) : 25;
  const text = `${cap1(everyWords(r0))}${w ? `, ${w.charAt(0).toLowerCase()}${w.slice(1)}` : ""}. If something takes that time, I use the next gap that week.`;
  const fall: KeepDraft = { name: name0, why: what.match(/because\s+(.+)/i)?.[1]?.trim() ?? null, icon: picFor(name0), plan: { minutes: long, days: r0.times, when: w || null, gets, from: when.slice(0, 600), text }, rhythm: { ...r0, minutes: long, words: plainWords(name0) } };
  const r = await json<{ name?: string; why?: string; text?: string; minutes?: number; when?: string; gets?: string; words?: string[]; icon?: string }>(
    `Turn someone's own words about a habit into a short name and a plan of one or two sentences: how often and when, then what happens in a hard week. Example: "Tuesdays and Thursdays before lunch. If a meeting takes one, I play on Saturday." First person. Use their own times and obstacle and don't invent any. minutes is how long one session usually lasts. words are 1 to 6 lower-case words or short names that would appear in the title of a calendar event that IS this habit, like ["tennis", "hitting session"]; leave out words that also name other kinds of events. icon is one of: ${PICS.map(([n]) => n).join(", ")}. Return {"name": "Play better tennis", "why": "their reason in their own words, or empty", "text": "...", "minutes": 60, "when": "Tuesdays and Thursdays before lunch", "gets": "meetings", "words": ["tennis"], "icon": "racket"}.`,
    `Today is ${today()}.\nWhat they want and why: ${what.slice(0, 1200)}\nHow often is enough: ${everyWords(r0)}\nWhen they could do it and what gets in the way: ${when.slice(0, 800) || "they didn't say"}`, 500);
  if (!r) return fall;
  const minutes = Math.round(Number(r.minutes)), m = minutes >= 5 && minutes <= 240 ? minutes : long;
  const words = [...new Set((Array.isArray(r.words) ? r.words : []).map((x) => clean(x, 40).toLowerCase()).filter((x) => x.length > 2))].slice(0, 6);
  return { name: clean(r.name, 60) || name0, why: clean(r.why, 300) || fall.why, icon: isPic(r.icon) ? r.icon : fall.icon,
    plan: { text: clean(r.text, 300) || text, minutes: m, days: r0.times, when: clean(r.when, 80) || w || null, gets: clean(r.gets, 120) || gets, from: when.slice(0, 600) },
    rhythm: { ...r0, minutes: m, words: words.length ? words : fall.rhythm.words } };
}
const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One outcome for this week and the first one or two small steps toward it. */
export async function draftWeek(g: Goal, ctx: { last: string | null; open: string[]; done: string[]; ideas: string[] }): Promise<{ outcome: string; steps: { title: string; minutes: number }[] } | null> {
  const mins = g.plan?.minutes ?? 30;
  const r = await json<{ outcome?: string; steps?: { title?: string; minutes?: number }[] }>(
    `Pick one outcome for this week toward someone's goal, and the next one or two steps. The outcome is something that will exist or be true by Sunday, under 9 words, lower case, no period, like "ten chapter ideas, cut to five". Each step starts with a verb, is easy to start, and fits in the minutes given; the first should feel almost too small, like "List ten chapter ideas, badly". Don't repeat what's done. If their open tasks already show the week's work, name that. Return {"outcome": "...", "steps": [{"title": "...", "minutes": 10}]}.`,
    [`Today is ${today()}.`, `Goal: ${g.name}${g.by ? `, by ${g.by}` : ""}`, g.why ? `Why: ${g.why}` : "", g.moving ? `What counts as moving: ${g.moving}` : "", g.results.length ? `They'll know it worked when: ${g.results.map((x) => `${x.text}${x.done ? " (done)" : ""}`).join("; ")}` : "",
      g.plan ? `Their plan: ${g.plan.text}` : "", `A step fits in ${mins} minutes.`, ctx.last ? `Last week's outcome: ${ctx.last}` : "", ctx.open.length ? `Open tasks for it: ${ctx.open.slice(0, 10).join("; ")}` : "", ctx.done.length ? `Done lately: ${ctx.done.slice(0, 10).join("; ")}` : "", ctx.ideas.length ? `Ideas they kept: ${ctx.ideas.slice(0, 5).join("; ")}` : ""].filter(Boolean).join("\n"), 500);
  const outcome = clean(r?.outcome, 90).replace(/\.$/, "");
  if (!outcome) return null;
  return { outcome, steps: (r?.steps ?? []).map((s) => ({ title: clean(s.title, 120), minutes: Math.max(5, Math.min(mins, Math.round(Number(s.minutes)) || mins)) })).filter((s) => s.title).slice(0, 2) };
}

/** A much smaller first piece of a step that keeps being put off. */
export async function smallerStep(goal: string, step: string): Promise<{ title: string; minutes: number }> {
  const r = await json<{ title?: string; minutes?: number }>(
    `A step keeps being put off because it's too big. Give one much smaller first piece of the same step that takes 5 to 10 minutes and can't really be done wrong. Starts with a verb, under 9 words. Return {"title": "...", "minutes": 5}.`, `Goal: ${goal}\nStep: ${step}`, 200);
  const title = clean(r?.title, 120);
  return title && title.toLowerCase() !== step.toLowerCase() ? { title, minutes: Math.max(5, Math.min(10, Math.round(Number(r?.minutes)) || 5)) } : { title: `Just the first five minutes: ${step.charAt(0).toLowerCase()}${step.slice(1)}`, minutes: 5 };
}
