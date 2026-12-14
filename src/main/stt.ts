import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SttStatus } from "@shared/types";
import { run } from "./exec";
import { healthy, problem } from "./health";
import { dataPath, STT_DIR } from "./paths";
import { settings } from "./settings";

/**
 * Speech-to-text on the PC with whisper.cpp (CUDA build, runs on the GPU).
 * Expects the release zip unpacked somewhere under stt/ and a ggml model
 * (.bin) in stt/models. A whisper-server process keeps the model loaded so
 * each phrase is fast; if it can't start, whisper-cli is used per phrase.
 */

const PORT = 8178;
/** The languages they speak, as whisper.cpp names them. */
const SPOKEN = new Set(["english", "romanian", "en", "ro"]);
let server: ChildProcess | null = null;
let serverReady: Promise<boolean> | null = null;
/** We stopped it on purpose (quit, settings): not a crash. */
let stopping = false;
/** Crash restarts in the last five minutes, so a broken install doesn't loop forever. */
let restarts: number[] = [];

const findFile = (dir: string, test: (name: string) => boolean, depth = 0): string | undefined => {
  if (!existsSync(dir) || depth > 4) return undefined;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    if (isDir) {
      const hit = findFile(full, test, depth + 1);
      if (hit) return hit;
    } else if (test(name.toLowerCase())) return full;
  }
  return undefined;
};

const locate = () => ({
  server: findFile(STT_DIR, (n) => n === "whisper-server.exe"),
  cli: findFile(STT_DIR, (n) => n === "whisper-cli.exe"),
  model: findFile(join(STT_DIR, "models"), (n) => n.startsWith("ggml-") && n.endsWith(".bin")),
});

export const sttStatus = (): SttStatus => {
  const f = locate();
  if (!f.server && !f.cli) return { ready: false, reason: `whisper.cpp isn't installed in ${STT_DIR} yet.` };
  if (!f.model) return { ready: false, reason: `No speech model in ${join(STT_DIR, "models")} yet.` };
  return { ready: true, binary: f.server ?? f.cli, model: f.model };
};

const startServer = (exe: string, model: string) => {
  serverReady ??= new Promise<boolean>((resolve) => {
    stopping = false;
    server = spawn(exe, ["-m", model, "--host", "127.0.0.1", "--port", String(PORT), "-l", settings.sttLanguage()], { windowsHide: true });
    let settled = false;
    let up = false;
    const finish = (ok: boolean) => {
      if (!settled) {
        settled = true;
        up = ok;
        if (ok) healthy("stt");
        else if (!stopping) problem("stt", "down", "Voice input couldn't start (whisper-server). Typing still works.");
        resolve(ok);
      }
    };
    // The server prints no "ready" line, so ask its HTTP port until it answers.
    const started = Date.now();
    const probe = async () => {
      if (settled) return;
      try {
        await fetch(`http://127.0.0.1:${PORT}/`, { signal: AbortSignal.timeout(1000) });
        return finish(true);
      } catch {
        /* not up yet */
      }
      if (Date.now() - started > 30_000 || !server) {
        finish(false);
        return stopStt();
      }
      setTimeout(() => void probe(), 300);
    };
    server.stdout?.resume();
    server.stderr?.resume();
    server.on("exit", (code) => {
      server = null;
      serverReady = null;
      finish(false);
      if (stopping || !up) return;
      // It was running and died: say so, and bring it back (at most 3 times in 5 minutes).
      const now = Date.now();
      restarts = restarts.filter((t) => now - t < 5 * 60_000);
      if (restarts.length >= 3) return problem("stt", "down", "Voice input keeps crashing (whisper-server). Typing still works.");
      restarts.push(now);
      problem("stt", "down", `Voice input stopped (whisper-server exited, code ${code ?? "?"}). Restarting it.`);
      setTimeout(warmStt, 2000);
    });
    server.on("error", () => finish(false));
    setTimeout(() => void probe(), 300);
  });
  return serverReady;
};

export const stopStt = () => {
  stopping = true;
  server?.kill();
  server = null;
  serverReady = null;
};

/** Warm the model up at launch so the first phrase isn't slow. */
export const warmStt = () => {
  const f = locate();
  if (f.server && f.model) void startServer(f.server, f.model);
};

/**
 * the user speaks Romanian and English, both in Latin script. On "auto", whisper
 * turns background noise or a mumble into Greek or Russian; that text is
 * dropped as "nothing understood" instead of reaching Ava as nonsense.
 */
const mostlyNonLatin = (text: string) => {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  const latin = letters.filter((c) => /\p{Script=Latin}/u.test(c)).length;
  return latin / letters.length < 0.7;
};

/**
 * What Whisper "hears" in silence or room noise: video outros and subtitle
 * credits it learned from, and a lone thank-you (4 of the 50 lone-name checks
 * in wake.log on 5 Dec were "Thank you."). A transcript that is only one of
 * these is dropped, so it never reaches her as if they had said it.
 */
const PHANTOMS = new Set(
  [
    "you",
    "thank you",
    "thanks",
    "thank you so much",
    "thanks for watching",
    "thank you for watching",
    "thank you so much for watching",
    "thanks for watching and see you next time",
    "please subscribe",
    "like and subscribe",
    "subtitles by the amara org community",
    "multumesc",
    "va multumesc",
    "multumesc pentru vizionare",
    "va multumesc pentru vizionare",
    "sa va multumim pentru vizionare",
    "nu uitati sa va abonati",
    "nu uitati sa va abonati la canal",
    "nu uitati sa va abonati la canalul meu",
    "multumit pentru vizionare",
    "multumim pentru vizionare",
    "abonati va",
    "gracias",
    "gracias por ver",
    "subtitulos realizados por la comunidad de amara org",
  ],
);
const phantom = (text: string) =>
  PHANTOMS.has(
    text
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim(),
  );

const clean = (s: string) => {
  const text = s
    .replace(/\[[^\]]*\]/g, " ") // [BLANK_AUDIO], [music], timestamps
    .replace(/\*[^*]*\*|\([^)]*\)|♪+/g, " ") // *sad music*, (applause), ♪: sounds, not words
    .replace(/\s+/g, " ")
    .trim();
  // Only punctuation (whisper writes "." for noise): nothing was said.
  if (!/[\p{L}\p{N}]/u.test(text)) return "";
  if (settings.sttLanguage() === "auto" && mostlyNonLatin(text)) return "";
  if (phantom(text)) return "";
  return text;
};

/**
 * Turns their recording into text, and reports when that fails or is slow.
 * `prompt` hints at words to expect (Whisper's initial prompt). Only for short
 * clips that need it: on silence Whisper may "hear" the hint itself.
 */
export const transcribe = async (wav: ArrayBuffer, prompt?: string): Promise<string> => {
  const started = Date.now();
  try {
    const text = await transcribeRaw(wav, prompt);
    const s = (Date.now() - started) / 1000;
    if (s > 4) problem("stt", "slow", `Hearing you took ${s.toFixed(1)} s (usually under 1 s). The graphics card may be busy.`);
    else healthy("stt");
    return text;
  } catch (err) {
    problem("stt", "down", `Voice input failed: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
};

const transcribeRaw = async (wav: ArrayBuffer, prompt?: string): Promise<string> => {
  const f = locate();
  if (!f.model || (!f.server && !f.cli)) throw new Error(sttStatus().reason);
  if (f.server && (await startServer(f.server, f.model))) {
    const ask = async (language: string) => {
      const form = new FormData();
      form.append("file", new Blob([wav], { type: "audio/wav" }), "speech.wav");
      form.append("response_format", "verbose_json");
      form.append("language", language);
      if (prompt) form.append("prompt", prompt);
      const res = await fetch(`http://127.0.0.1:${PORT}/inference`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
      return res.ok ? ((await res.json()) as { text?: string; language?: string }) : null;
    };
    const chosen = settings.sttLanguage();
    const first = await ask(chosen);
    if (first) {
      // They speak English or Romanian. On "auto", Whisper sometimes hears their
      // Romanian (or the room) as Spanish or Italian: hear it again as Romanian.
      const heardAs = (first.language ?? "").toLowerCase();
      if (chosen === "auto" && heardAs && !SPOKEN.has(heardAs)) {
        const again = await ask("ro");
        if (again) return clean(again.text ?? "");
      }
      return clean(first.text ?? "");
    }
  }
  if (!f.cli) throw new Error("The speech server didn't start.");
  const tmp = dataPath(`speech-${Date.now()}.wav`);
  writeFileSync(tmp, Buffer.from(wav));
  try {
    const r = await run(f.cli, ["-m", f.model, "-f", tmp, "-l", settings.sttLanguage(), "-nt", "-np", ...(prompt ? ["--prompt", prompt] : [])], { timeoutMs: 120_000 });
    if (r.code !== 0) throw new Error("whisper-cli failed: " + r.stderr.slice(-300));
    return clean(r.stdout);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      /* already gone */
    }
  }
};
