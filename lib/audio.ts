import { sql } from "./db";
import { speakable } from "./speech";

type Mark = { key: string; title: string; start: number; frac?: number; at?: number };

/**
 * Turn spoken text into an MP3 with ElevenLabs and store it on the brief row.
 * When the brief has chapters, ask ElevenLabs for character timings too, so the player can jump
 * straight to a chapter. If timings aren't available, chapters fall back to their share of the text.
 * Returns true when audio was made, false when ElevenLabs isn't configured.
 */
export async function synthesize(briefId: string, text: string): Promise<boolean> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return false;
  const voice = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
  const [row] = await sql()<{ chapters: Mark[] | null }[]>`select stats->'chapters' as chapters from briefs where id = ${briefId}`;
  const marks = Array.isArray(row?.chapters) && row.chapters.length > 1 ? row.chapters : null;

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
  if (marks) {
    const timed = marks.map((c, i) => {
      const o = offsets[i];
      const at = starts && starts.length >= say.length * 0.9 ? starts[Math.min(o, starts.length - 1)] : undefined;
      return { ...c, frac: o / say.length, ...(at !== undefined && Number.isFinite(at) ? { at: i === 0 ? 0 : at } : {}) };
    });
    await sql()`update briefs set audio_mp3 = ${audio}, stats = jsonb_set(stats, '{chapters}', ${sql().json(timed)}) where id = ${briefId}`;
  } else {
    await sql()`update briefs set audio_mp3 = ${audio} where id = ${briefId}`;
  }
  return true;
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
