import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import { healthy, problem } from "./health";
import { TTS_DIR } from "./paths";

/**
 * Ava's own voice, made on this PC by OmniVoice (scripts\setup-local-voice.ps1).
 * A small Python server (scripts\tts\server.py, shipped with the app) keeps the
 * model loaded on the graphics card and turns one sentence at a time into a WAV
 * in her voice (scripts\tts\voice\ava.wav, an invented voice). It listens on
 * 127.0.0.1 only, starts on first use (or at launch) and stops when Ava quits.
 */

const PORT = 8179;
const URL = `http://127.0.0.1:${PORT}`;
const python = () => join(TTS_DIR, ".venv", "Scripts", "python.exe");
const scriptDir = () => (app.isPackaged ? join(process.resourcesPath, "tts") : join(app.getAppPath(), "scripts", "tts"));

let server: ChildProcess | null = null;
let ready: Promise<boolean> | null = null;
let stopping = false;
let restarts: number[] = [];

/** Installed: the Python, the model, the server script and her voice clip are all there. */
export const localVoiceReady = () =>
  existsSync(python()) &&
  existsSync(join(TTS_DIR, "hf", "hub", "models--k2-fsa--OmniVoice")) &&
  existsSync(join(scriptDir(), "server.py")) &&
  existsSync(join(scriptDir(), "voice", "ava.wav"));

const start = () => {
  ready ??= new Promise<boolean>((resolve) => {
    stopping = false;
    let settled = false;
    let up = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      up = ok;
      if (ok) healthy("voice");
      else if (!stopping) problem("voice", "down", "My own voice didn't start (OmniVoice), so I'm using another voice.");
      resolve(ok);
    };
    server = spawn(python(), ["-u", join(scriptDir(), "server.py"), "--port", String(PORT), "--tts-dir", TTS_DIR], {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONWARNINGS: "ignore" },
    });
    server.stdout?.resume();
    server.stderr?.resume();
    // Python plus the model take 10-20 s to load; ask the port until it answers.
    const began = Date.now();
    const probe = async () => {
      if (settled) return;
      try {
        const res = await fetch(`${URL}/health`, { signal: AbortSignal.timeout(1000) });
        if (res.ok) return finish(true);
      } catch {
        /* not up yet */
      }
      if (Date.now() - began > 120_000 || !server) {
        finish(false);
        return stopLocalVoice();
      }
      setTimeout(() => void probe(), 500);
    };
    server.on("exit", (code) => {
      server = null;
      ready = null;
      finish(false);
      if (stopping || !up) return;
      // It was running and died: say so, and bring it back (at most 3 times in 5 minutes).
      const now = Date.now();
      restarts = restarts.filter((t) => now - t < 5 * 60_000);
      if (restarts.length >= 3) return problem("voice", "down", "My own voice keeps crashing (OmniVoice), so I'm using another voice.");
      restarts.push(now);
      problem("voice", "down", `My own voice stopped (OmniVoice exited, code ${code ?? "?"}). Restarting it.`);
      setTimeout(warmLocalVoice, 2000);
    });
    server.on("error", () => finish(false));
    setTimeout(() => void probe(), 1000);
  });
  return ready;
};

/**
 * Keeps her voice quick between conversations: after a few idle minutes the
 * graphics card lets the model go cold, and the next first sentence took far
 * longer (32 s once, 4 Dec). A tiny sentence every few idle minutes, thrown away.
 */
const KEEP_WARM_MS = 4 * 60_000;
let lastUsed = 0;
let keepWarm: NodeJS.Timeout | null = null;
const startKeepWarm = () => {
  keepWarm ??= setInterval(() => {
    if (!server || Date.now() - lastUsed < KEEP_WARM_MS) return;
    lastUsed = Date.now();
    fetch(`${URL}/speak`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Hm.", lang: "en" }),
      signal: AbortSignal.timeout(60_000),
    })
      .then((r) => r.arrayBuffer())
      .catch(() => {
        /* a failure shows up on the next real sentence */
      });
  }, 30_000);
};

/** Load the model at launch so her first reply isn't slow. */
export const warmLocalVoice = () => {
  if (!localVoiceReady()) return;
  void start();
  startKeepWarm();
};

export const stopLocalVoice = () => {
  if (keepWarm) clearInterval(keepWarm);
  keepWarm = null;
  stopping = true;
  server?.kill();
  server = null;
  ready = null;
};

/** Romanian if it has Romanian letters or common Romanian words; English otherwise. */
export const languageOf = (text: string): "ro" | "en" =>
  /[ăâîșşțţ]/i.test(text) || /(^|[^\p{L}])(și|sau|este|sunt|pentru|care|vrei|bine|acum|nu|cu)(?=$|[^\p{L}])/iu.test(text) ? "ro" : "en";

/**
 * One sentence (or a few) in her voice, as WAV. Throws when it can't.
 * `lang` comes from the whole reply, so a short "OK, the user." inside Romanian stays Romanian.
 */
export const localSpeak = async (text: string, lang = languageOf(text), fine = false): Promise<ArrayBuffer> => {
  if (!(await start())) throw new Error("not running");
  const began = Date.now();
  lastUsed = began;
  const res = await fetch(`${URL}/speak`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, lang, fine }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`OmniVoice answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const audio = await res.arrayBuffer();
  const s = (Date.now() - began) / 1000;
  if (s > 6) problem("voice", "slow", `Making my voice took ${s.toFixed(0)} s for one sentence (usually about 1 s). The graphics card may be busy.`);
  else healthy("voice");
  return audio;
};
