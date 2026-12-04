import { sql } from "./db";
import { speakable } from "./speech";

/**
 * Turn spoken text into an MP3 with ElevenLabs and store it on the brief row.
 * Returns true when audio was made, false when ElevenLabs isn't configured.
 */
export async function synthesize(briefId: string, text: string): Promise<boolean> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return false;
  const voice = process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({ text: speakable(text), model_id: process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2", apply_text_normalization: "on" }),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const audio = Buffer.from(await res.arrayBuffer());
  await sql()`update briefs set audio_mp3 = ${audio} where id = ${briefId}`;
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
