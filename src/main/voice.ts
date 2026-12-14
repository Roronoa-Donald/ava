import { appendFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import type { VoiceOption } from "@shared/types";
import { healthy, problem } from "./health";
import { localSpeak, localVoiceReady } from "./localvoice";
import { dataPath } from "./paths";
import { secrets, settings } from "./settings";

/**
 * Her voice, made in the main process so keys never reach the window.
 * Engines, in order: her own voice on this PC (OmniVoice), then ElevenLabs if
 * a key and voice are set, then null, and the window uses the Windows voice.
 * The "Voice engine" setting picks where the chain starts.
 */

/**
 * Each time her voice falls back to another engine, one line in data/voice.log:
 * when, which engine failed and why. The health note only shows the latest
 * problem; this shows how often it happens. Kept small.
 */
const voiceLog = (engine: string, why: string) => {
  try {
    const file = dataPath("voice.log");
    if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${engine} failed: ${why.slice(0, 300)}\n`);
  } catch {
    /* logging must never break her voice */
  }
};

const API = "https://api.elevenlabs.io/v1";
const MODEL = process.env.ELEVENLABS_MODEL || "eleven_v4_turbo";

export const listVoices = async (): Promise<VoiceOption[]> => {
  const key = secrets.elevenLabsKey();
  if (!key) throw new Error("Add your ElevenLabs API key first.");
  const res = await fetch(`${API}/voices`, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(res.status === 401 ? "ElevenLabs didn't accept that key." : `ElevenLabs answered ${res.status}.`);
  const body = (await res.json()) as {
    voices?: { voice_id: string; name: string; description?: string; preview_url?: string; labels?: Record<string, string> }[];
  };
  return (body.voices ?? [])
    .map((v) => ({
      id: v.voice_id,
      name: v.name,
      description: v.description || Object.values(v.labels ?? {}).join(", "),
      previewUrl: v.preview_url,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

const elevenLabsSpeak = async (text: string): Promise<ArrayBuffer | null> => {
  const key = secrets.elevenLabsKey();
  const voiceId = settings.voiceId();
  const line = text.trim().slice(0, 2500);
  if (!key || !voiceId || !line) return null;
  const started = Date.now();
  const failed = (why: string) => {
    voiceLog("elevenlabs", why);
    problem("voice", "down", `ElevenLabs failed (${why}), so I'm using the Windows voice.`);
    return null;
  };
  try {
    const res = await fetch(`${API}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({
        text: line,
        model_id: MODEL,
        voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, speed: 1, use_speaker_boost: true },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!res.ok) {
      console.error(`Ava voice: ElevenLabs ${res.status}`);
      return failed(res.status === 401 ? "key not accepted" : res.status === 429 ? "out of credits or too many requests" : `error ${res.status}`);
    }
    const audio = await res.arrayBuffer();
    const s = (Date.now() - started) / 1000;
    if (s > 6) problem("voice", "slow", `ElevenLabs took ${s.toFixed(0)} s to make my voice.`);
    else healthy("voice");
    return audio;
  } catch (err) {
    console.error("Ava voice:", err instanceof Error ? err.message : err);
    return failed(err instanceof Error && err.name === "TimeoutError" ? "no answer in 45 s" : "can't reach it");
  }
};

/** The engine she starts with: the setting, or her own voice when it's installed. */
export const voiceEngine = () => {
  const chosen = settings.voiceEngine();
  if (chosen === "local" && !localVoiceReady()) return secrets.elevenLabsKey() ? "elevenlabs" : "windows";
  return chosen;
};

/** One piece of her reply as audio (WAV or MP3), or null for the Windows voice. */
export const speakText = async (text: string, lang?: "en" | "ro", fine = false): Promise<ArrayBuffer | null> => {
  const line = text.trim().slice(0, 2500);
  if (!line) return null;
  const engine = voiceEngine();
  if (engine === "windows") return null;
  if (engine === "local") {
    try {
      return await localSpeak(line, lang, fine);
    } catch (err) {
      console.error("Ava voice (local):", err instanceof Error ? err.message : err);
      voiceLog("local", err instanceof Error ? err.message : String(err));
      problem("voice", "down", `My own voice failed (${err instanceof Error ? err.message : "unknown error"}), so I'm using another voice.`);
    }
  }
  return elevenLabsSpeak(line);
};
