import { sql } from "./db";
import { speakable } from "./speech";

/** Brief kinds voiced as soon as they're written: the scheduled ones you're told to listen to. Everything
 * else (welcome-back, refresh, ad hoc) is voiced the first time someone presses play (see ensureAudio). */
export const VOICE_EAGERLY = new Set(["morning", "evening"]);

export type Mark = { key: string; title: string; start: number; frac?: number; at?: number };

/**
 * Turn spoken text into an MP3 with ElevenLabs and store it on the brief row.
 * When the brief has chapters, ask ElevenLabs for character timings too, so the player can jump
 * straight to a chapter. If timings aren't available, chapters fall back to their share of the text.
 * Returns true when audio was made, false when ElevenLabs isn't configured.
 */
export async function synthesize(briefId: string, text: string): Promise<boolean> {
  if (!process.env.ELEVENLABS_API_KEY) return false;
  const [row] = await sql()<{ chapters: Mark[] | null }[]>`select stats->'chapters' as chapters from briefs where id = ${briefId}`;
  const marks = Array.isArray(row?.chapters) && row.chapters.length > 1 ? row.chapters : null;
  const { audio, timed } = await voiceText(text, marks);
  if (timed) {
    await sql()`update briefs set audio_mp3 = ${audio}, stats = jsonb_set(stats, '{chapters}', ${sql().json(timed)}) where id = ${briefId}`;
  } else {
    await sql()`update briefs set audio_mp3 = ${audio} where id = ${briefId}`;
  }
  return true;
}

/**
 * ElevenLabs text to speech for any spoken text (briefs, meeting prep). With chapter marks (character offsets
 * into `text`), each chapter is made speakable on its own and timed, so the player can jump to it.
 */
export async function voiceText(text: string, marks: Mark[] | null): Promise<{ audio: Buffer; timed: Mark[] | null }> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY is not set");
  const voice = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";

  // Make each chapter speakable on its own and remember where it starts in what the voice reads.
  let say = speakable(text);
  let offsets: number[] = [];
  if (marks) {
    const segs = marks.map((c, i) => speakable(text.slice(c.start, marks[i + 1]?.start ?? text.length)));
    say = "";
    offsets = segs.map((seg) => { const at = say ? say.length + 1 : 0; say = say ? `${say} ${seg}` : seg; return at; });
  }
  const body = JSON.stringify({ text: say, model_id: process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2", apply_text_normalization: "on" });
  const headers = { "xi-api-key": apiKey, "Content-Type": "application/json" };
  const base = `https://api.elevenlabs.io/v1/text-to-speech/${voice}`;

  let audio: Buffer | null = null;
  let starts: number[] | null = null;
  if (marks) {
    const res = await fetch(`${base}/with-timestamps?output_format=mp3_44100_128`, { method: "POST", headers, body }).catch(() => null);
    if (res?.ok) {
      const j = (await res.json()) as { audio_base64?: string; alignment?: { character_start_times_seconds?: number[] } };
      if (j.audio_base64) {
        audio = Buffer.from(j.audio_base64, "base64");
        starts = j.alignment?.character_start_times_seconds ?? null;
      }
    }
  }
  if (!audio) {
    const res = await fetch(`${base}?output_format=mp3_44100_128`, { method: "POST", headers: { ...headers, Accept: "audio/mpeg" }, body });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
    audio = Buffer.from(await res.arrayBuffer());
  }
  const timed = marks
    ? marks.map((c, i) => {
        const o = offsets[i];
        const at = starts && starts.length >= say.length * 0.9 ? starts[Math.min(o, starts.length - 1)] : undefined;
        return { ...c, frac: o / say.length, ...(at !== undefined && Number.isFinite(at) ? { at: i === 0 ? 0 : at } : {}) };
      })
    : null;
  return { audio, timed };
}

/**
 * Store audio that Claude made elsewhere (for example with the ElevenLabs connector).
 * Base64 is stored as-is. A URL is downloaded and stored so expiring links keep working;
 * if the download fails, the URL itself is kept.
 */
export async function attachAudio(briefId: string, opts: { audio_url?: string; audio_base64?: string }) {
  if (opts.audio_base64) {
    const bytes = Buffer.from(opts.audio_base64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/, ""), "base64");
    await sql()`update briefs set audio_mp3 = ${bytes} where id = ${briefId}`;
    return { stored: "bytes", size: bytes.length };
  }
  if (opts.audio_url) {
    try {
      const res = await fetch(opts.audio_url);
      if (res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length > 1000) {
          await sql()`update briefs set audio_mp3 = ${bytes}, audio_url = ${opts.audio_url} where id = ${briefId}`;
          return { stored: "bytes", size: bytes.length };
        }
      }
    } catch {}
    await sql()`update briefs set audio_url = ${opts.audio_url} where id = ${briefId}`;
    return { stored: "url" };
  }
  return { stored: "nothing" };
}

/**
 * Make sure a brief has audio, voicing it now if it doesn't. Used when someone presses play on a brief
 * that hasn't been voiced yet, so ElevenLabs is only paid for briefs that are heard. Two requests at once
 * (the browser asks for a byte range, then another) voice it once: the second waits for the first.
 */
export async function ensureAudio(briefId: string): Promise<boolean> {
  const db = sql();
  const has = async () => {
    const [b] = await db<{ has: boolean; text: string | null }[]>`
      select (audio_mp3 is not null or audio_url is not null) as has, spoken_text as text from briefs where id = ${briefId}`;
    return b;
  };
  const b = await has();
  if (!b) return false;
  if (b.has) return true;
  if (!b.text || !process.env.ELEVENLABS_API_KEY) return false;
  const [claimed] = await db<{ n: number }[]>`
    insert into events (user_id, type, summary) select 'me', 'run', ${`voicing:${briefId}`}
    where not exists (select 1 from events where type = 'run' and summary = ${`voicing:${briefId}`}
                      and created_at > now() - interval '4 minutes')
    returning 1 as n`;
  if (claimed) return synthesize(briefId, b.text).catch(() => false);
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    if ((await has())?.has) return true;
  }
  return false;
}
