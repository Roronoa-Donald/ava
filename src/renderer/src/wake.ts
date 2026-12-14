import { createModel, type KaldiRecognizer, type Model } from "vosk-browser";
import type { WakeBridge } from "@shared/types";

/**
 * Listens for "Hi Ava" (or just "Ava") with Vosk, an offline speech recogniser,
 * restricted to a few phrases so anything else is heard as "[unk]". Runs in a
 * hidden window; nothing leaves the PC. While Ava is busy (thinking, listening,
 * speaking) the main process pauses it, so her own voice can't wake her.
 */

declare global {
  interface Window {
    wake: WakeBridge;
  }
}

const GREETINGS = ["hi", "hey", "hello"];
/**
 * "Eva" counts as her name too: through a real microphone a clear "Ava" was often
 * heard as "eva" (and accents vary), so telling them apart missed real wakes. The
 * price: "Hey Eva" wakes her as well.
 */
const NAMES = ["ava", "eva"];
const GRAMMAR = JSON.stringify([...GREETINGS.flatMap((g) => NAMES.map((n) => `${g} ${n}`)), ...NAMES, "[unk]"]);
/** How sure Vosk must be about both words of "hi ava" (0-1). A first guess, not tuned on their voice. */
const MIN_CONFIDENCE = 0.45;
/**
 * Her name on its own wakes her too (the user asked for it), but Vosk hears it in
 * almost any short sound, so a lone name must start the phrase or follow a short
 * pause, and then Whisper must hear it too (see confirmName in main/wake.ts).
 */
const MIN_NAME_ALONE_CONFIDENCE = 0.3; // tuned on their wake.log, 2 Dec: real calls scored 0.30-1.0
const MIN_PAUSE_BEFORE_NAME = 0.2;

let listening = false;
let recognizer: KaldiRecognizer | null = null;

/**
 * The last few seconds fed to Vosk, so a lone "Ava" can be sent to Whisper to
 * confirm. Vosk's word times count seconds of audio fed to it; so does `fed`.
 */
const RING_SECONDS = 6;
let ring = new Float32Array(16000 * RING_SECONDS);
let ringRate = 16000;
let fed = 0;
const remember = (chunk: Float32Array, rate: number) => {
  if (rate !== ringRate) {
    ringRate = rate;
    ring = new Float32Array(Math.round(rate * RING_SECONDS));
  }
  for (let i = 0; i < chunk.length; i++) ring[(fed + i) % ring.length] = chunk[i];
  fed += chunk.length;
};
/** The audio from..to seconds as a 16-bit mono WAV, or null when it has left the ring. */
const clip = (from: number, to: number) => {
  const a = Math.max(Math.round(from * ringRate), fed - ring.length, 0);
  const b = Math.min(Math.round(to * ringRate), fed);
  if (b - a < ringRate * 0.2) return null;
  const out = new ArrayBuffer(44 + (b - a) * 2);
  const v = new DataView(out);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + (b - a) * 2, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, ringRate, true);
  v.setUint32(28, ringRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, (b - a) * 2, true);
  for (let s = a; s < b; s++) v.setInt16(44 + (s - a) * 2, Math.max(-1, Math.min(1, ring[s % ring.length])) * 32767, true);
  return out;
};
/** Around a lone name: a little before, a little after (Whisper needs some context). */
const CLIP_BEFORE = 0.8;
const CLIP_AFTER = 0.6;
/** For "Hi Ava": enough before the name to hold the greeting. */
const GREETING_BEFORE = 1.4;

type Word = { word: string; conf: number; start: number; end: number };
/**
 * The name must be one short word. With a greeting, it must come right after it.
 * Only the name's length is checked: Vosk stretches the greeting over any silence before it.
 */
const MAX_NAME_SECONDS = 1;
const MAX_GAP_SECONDS = 0.3;
/** A greeting heard without her name is logged only if it's this short (real ones are 0.15-1.5 s). */
const MAX_GREETING_LOGGED = 2;

/** "hi/hey/hello ava", or "ava" alone after a pause, anywhere in what was heard (other talk is "[unk]"). */
const onResult = (result: { text: string; result?: Word[] }) => {
  const text = (result.text ?? "").trim();
  const words = result.result ?? [];
  // Logged only when it could matter: her name, or a greeting short enough to be
  // spoken. Background noise comes out as a lone "hi"/"hey" stretched over ~20 s
  // (hundreds a day, 5 Dec) or as "[unk]"; neither can wake her, so neither is logged.
  const worthLogging = words.some((w) => NAMES.includes(w.word) || (GREETINGS.includes(w.word) && w.end - w.start <= MAX_GREETING_LOGGED));
  if (text && worthLogging) window.wake.log(`${text} ${JSON.stringify(words)}`);
  for (let i = 0; i < words.length; i++) {
    const name = words[i];
    if (!NAMES.includes(name.word)) continue;
    if (name.end - name.start > MAX_NAME_SECONDS) {
      window.wake.log("ignored (name too long to be one word)");
      continue;
    }
    const prev = i > 0 ? words[i - 1] : undefined;

    // "Hi Ava": greeting straight before the name.
    if (prev && GREETINGS.includes(prev.word) && name.start - prev.end <= MAX_GAP_SECONDS) {
      const conf = Math.min(prev.conf, name.conf);
      if (conf < MIN_CONFIDENCE) {
        window.wake.log(`ignored (confidence ${conf.toFixed(2)})`);
        continue;
      }
      // Whisper checks this too: TV and video speech came through as "hi eva" or
      // "hello ava" at full confidence (8 of 11 turns on 8 Dec were background audio).
      // The greeting is about a second before the name; Vosk may stretch it longer.
      const audio = clip(name.start - GREETING_BEFORE, name.end + CLIP_AFTER);
      return window.wake.heard(`${prev.word} ${name.word}`, conf, audio ?? undefined);
    }

    // "Ava" alone: stricter, and not in the middle of other talk.
    if (prev && name.start - prev.end < MIN_PAUSE_BEFORE_NAME) {
      window.wake.log("ignored (name in the middle of other talk)");
      continue;
    }
    if (name.conf < MIN_NAME_ALONE_CONFIDENCE) {
      window.wake.log(`ignored (name alone, confidence ${name.conf.toFixed(2)})`);
      continue;
    }
    // Only a candidate: main asks Whisper whether her name was really said.
    const audio = clip(name.start - CLIP_BEFORE, name.end + CLIP_AFTER);
    if (!audio) {
      window.wake.log("ignored (name alone, audio already gone)");
      continue;
    }
    return window.wake.heard(name.word, name.conf, audio);
  }
};

/** 16-bit PCM WAV to floats (development test recordings). */
const wavToFloats = (buf: ArrayBuffer) => {
  const view = new DataView(buf);
  let offset = 12;
  let rate = 16000;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") rate = view.getUint32(offset + 12, true);
    if (id === "data") {
      const samples = new Float32Array(size / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(offset + 8 + i * 2, true) / 32768;
      return { samples, rate };
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error("Not a PCM WAV.");
};

const runTests = async (rec: KaldiRecognizer, files: ArrayBuffer[]) => {
  for (const [i, file] of files.entries()) {
    const { samples, rate } = wavToFloats(file);
    window.wake.log(`test ${i + 1}: ${(samples.length / rate).toFixed(1)} s at ${rate} Hz`);
    const padded = new Float32Array(samples.length + rate * 2.5); // trailing silence ends the phrase
    padded.set(samples);
    for (let at = 0; at < padded.length; at += 4096) {
      const chunk = padded.subarray(at, at + 4096);
      remember(chunk, rate);
      rec.acceptWaveformFloat(chunk, rate);
    }
    await new Promise((r) => setTimeout(r, 3500));
  }
  window.wake.log("tests done");
};

const start = async () => {
  window.wake.status("loading");
  let model: Model;
  try {
    model = await createModel(window.wake.modelUrl, -1);
  } catch (err) {
    window.wake.status("error", `The wake-word model didn't load: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  model.on("error", (m) => window.wake.status("error", `Wake word: ${"error" in m ? m.error : "unknown error"}`));
  const tests = await window.wake.testAudio();

  let stream: MediaStream | null = null;
  let ctx: AudioContext;
  if (tests) ctx = new AudioContext();
  else {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      window.wake.status("error", "I can't open the microphone to listen for \"Hi Ava\". Check Windows' microphone privacy settings.");
      return;
    }
    // Vosk's model is 16 kHz: asking for it here means a third of the samples to process (less CPU).
    ctx = new AudioContext({ sampleRate: 16000 });
  }

  const rec = new model.KaldiRecognizer(tests ? 16000 : ctx.sampleRate, GRAMMAR);
  rec.setWords(true);
  rec.on("result", (m) => {
    if ("result" in m && m.result && "text" in m.result) onResult(m.result as { text: string; result?: Word[] });
  });
  recognizer = rec;

  if (tests) return void runTests(rec, tests);

  const source = ctx.createMediaStreamSource(stream!);
  const node = ctx.createScriptProcessor(4096, 1, 1);
  node.onaudioprocess = (e) => {
    if (!listening) return;
    try {
      remember(e.inputBuffer.getChannelData(0), e.inputBuffer.sampleRate);
      rec.acceptWaveform(e.inputBuffer);
    } catch (err) {
      console.error("acceptWaveform", err);
    }
  };
  // The processor only runs when connected to the output; a silent gain keeps it quiet.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(node);
  node.connect(mute);
  mute.connect(ctx.destination);
  stream!.getAudioTracks()[0]?.addEventListener("ended", () => window.wake.status("error", "The microphone went away (unplugged or taken by another app)."));
  window.wake.status(listening ? "listening" : "paused");
};

window.wake.onControl((listen) => {
  if (listen === listening) return;
  listening = listen;
  // Drop whatever was half-heard before a pause.
  if (!listen) recognizer?.retrieveFinalResult();
  if (recognizer) window.wake.status(listen ? "listening" : "paused");
});

void start().catch((err) => window.wake.status("error", `Wake word stopped: ${err instanceof Error ? err.message : String(err)}`));
