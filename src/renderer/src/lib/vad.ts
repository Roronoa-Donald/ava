import { type FrameProcessorOptions, MicVAD } from "@ricky0123/vad-web";

/**
 * Silero voice activity detection on the microphone (a small neural network,
 * run in this window with WebAssembly; nothing leaves the PC). It tells speech
 * from noise far better than a loudness meter: TV, music, typing and fans stay
 * "not speech". One detector, loaded once and reused in two modes:
 *   - while she listens: when he has finished his sentence (App.tsx);
 *   - while she talks: when he starts talking over her (bargein.ts).
 * Its files come from the ava-vad: scheme (main/vadassets.ts).
 */

const ASSETS = "ava-vad://assets/";

export interface VadHandlers {
  /** Speech seems to start (may still be a misfire). */
  onStart?: () => void;
  /** Speech has lasted minSpeechMs: really him (or something speech-like). */
  onRealStart?: () => void;
  /** Speech ended; its audio, 16 kHz mono. */
  onEnd?: (audio: Float32Array) => void;
  /** Speech started but was too short to count. */
  onMisfire?: () => void;
  /** Every 32 ms frame of microphone audio (16 kHz mono), speech or not. */
  onFrame?: (frame: Float32Array) => void;
}

let vad: MicVAD | null = null;
let loading: Promise<MicVAD | null> | null = null;
let handlers: VadHandlers = {};
let failure: string | null = null;

/** Why it couldn't load, if it couldn't (callers fall back to the loudness meter). */
export const vadFailure = () => failure;

const load = () =>
  (loading ??= MicVAD.new({
    model: "v5",
    baseAssetPath: ASSETS,
    onnxWASMBasePath: ASSETS,
    startOnLoad: false,
    // One thread: several need cross-origin isolation, which her window doesn't have.
    ortConfig: (ort) => {
      ort.env.wasm.numThreads = 1;
    },
    onSpeechStart: () => handlers.onStart?.(),
    onSpeechRealStart: () => handlers.onRealStart?.(),
    onSpeechEnd: (audio) => handlers.onEnd?.(audio),
    onVADMisfire: () => handlers.onMisfire?.(),
    onFrameProcessed: (_p, frame) => handlers.onFrame?.(frame),
  })
    .then((v) => {
      console.info("Ava: voice detection ready");
      return (vad = v);
    })
    .catch((err: unknown) => {
      failure = err instanceof Error ? err.message : String(err);
      console.warn("Ava: voice detection didn't load:", failure);
      return null;
    }));

/** Loads it ahead of time, so the first use is quick. */
export const warmVad = () => void load();

/** Starts listening with these settings and handlers. False when it isn't available. */
export const startVad = async (options: Partial<FrameProcessorOptions>, h: VadHandlers) => {
  const v = await load();
  if (!v) return false;
  handlers = h;
  v.setOptions(options);
  await v.start();
  return true;
};

/**
 * Stops listening. Given the handlers it started with, it stops only if they're
 * still the current ones: when an interruption hands the microphone straight to
 * her listening, the barge-in watcher shutting down late mustn't stop that.
 */
export const stopVad = async (owner?: VadHandlers) => {
  if (owner && handlers !== owner) return;
  handlers = {};
  await vad?.pause();
};

/** 16 kHz mono floats as a 16-bit WAV, as Whisper wants it. */
export const floatsToWav = (samples: Float32Array, rate = 16000) => {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  out.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, "data");
  out.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  return out.buffer;
};
