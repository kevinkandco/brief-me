import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Reader } from "./reader";
import { fromNewsletter, getRead, loadArticle, readingPage, readTask, sitting, validThread, type ReadItem } from "@/lib/reading";
import { READ, threadOfKey } from "@/lib/readkey";
import { activeMode, getProfile } from "@/lib/db";
import { untilLabelOf } from "@/lib/away";
import { getWorking } from "@/lib/modes";
import { sideMusic } from "@/lib/spotify";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reading · Brief Me" };

/** One newsletter at a time, nothing else on the screen. */
export default async function ReadOne({ params }: { params: Promise<{ thread: string }> }) {
  const { thread } = await params;
  if (!validThread(thread)) redirect("/read");
  const item = await getRead(thread);
  if (!item) redirect("/read");
  const [a, s, page, issue, profile, w] = await Promise.all([
    loadArticle(item.thread, item.account, item.msgId, { subject: item.title, from: item.from }).catch((e) => { console.error("reader", (e as Error).message); return null; }),
    sitting(), readingPage(), fromNewsletter(item).catch(() => false), getProfile(), getWorking().catch(() => null),
  ]);

  // Older builds of the Mac app don't name themselves: a WebKit view on a Mac with no "Safari" in it.
  const ua = (await headers()).get("user-agent") ?? "";
  const mac = /BriefMeMac/.test(ua) || (/Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Safari\//.test(ua));

  // Reading on the side (Dec 22): opened from Away, or as a break from a Focus task. The mode, its timer and its tasks
  // stay as they are, and closing it goes back there.
  const mode = activeMode(profile);
  const inSitting = s.live && s.tasks.some((t) => t.key === READ + thread);
  const until = profile.mode_until ? new Date(profile.mode_until).toISOString() : null;
  const aside = mode && !inSitting ? {
    mode: mode === "offline" ? "away" : mode, until, untilLabel: untilLabelOf(mode, until),
    task: mode === "focus" && w?.title && !w.none ? w.title : null,
  } : null;

  // In a sitting: its newsletters. Otherwise: what you picked, with this one first if it isn't a pick.
  const picks = page.next.map(readTask);
  const list = inSitting ? s.tasks : picks.some((t) => threadOfKey(t.key) === thread) ? picks : [readTask(item), ...picks];
  const all: ReadItem[] = [...page.next, ...page.might, ...page.rest];
  const mins = (t: string, m: number | null) => m ?? all.find((i) => i.thread === t)?.minutes ?? null;
  const tasks = list.map((t) => { const th = threadOfKey(t.key); return { thread: th, title: t.title, from: t.source ?? "", minutes: mins(th, t.minutes), done: inSitting && s.done.includes(t.key) && !page.next.some((n) => n.thread === th) }; });
  if (!tasks.some((t) => t.thread === thread)) tasks.unshift({ thread, title: item.title, from: item.from, minutes: item.minutes, done: false });
  const more = [...page.next, ...page.might].filter((i) => !tasks.some((t) => t.thread === i.thread)).slice(0, 4).map((i) => ({ thread: i.thread, title: i.title, from: i.from, minutes: i.minutes }));

  return (
    <Reader key={thread} thread={thread} title={item.title} from={item.from} sender={issue ? item.sender : ""} at={a?.at ?? item.at} url={item.url}
      article={a && !a.thin ? { html: a.html, minutes: a.minutes } : null} original={a?.original ?? null} webUrl={a?.webUrl ?? item.webUrl}
      progress={item.state === "done" ? 0 : item.progress ?? 0} tasks={tasks} more={more} always={page.always.some((x) => x.sender === item.sender)}
      live={inSitting} until={s.until} inBlock={inSitting && !!s.block} others={inSitting ? s.others : 0} aside={aside} mac={mac} music={await sideMusic("reading", mode)} />
  );
}
