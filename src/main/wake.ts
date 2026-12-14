import { app, BrowserWindow, ipcMain, protocol } from "electron";
import { appendFileSync, createReadStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { healthy, problem } from "./health";
import { dataPath, WAKE_DIR } from "./paths";
import { settings } from "./settings";
import { sttStatus, transcribe } from "./stt";
import { VAD_SCHEME } from "./vadassets";
import { mayBeHerNameMisheard, SAID_HER_NAME } from "./wakename";

/**
 * "Hi Ava": a hidden window runs Vosk (offline speech recognition, WebAssembly)
 * on the microphone, limited to a few phrases. It has its own preload with no
 * access to chat, files or settings, because its page must allow eval.
 * The model is served from the project's wake folder through the ava-wake: scheme;
 * the window keeps an extracted copy in its own storage (under data\electron).
 */

const SCHEME = "ava-wake";
const modelFile = () => join(WAKE_DIR, "model.tar.gz");
export const wakeModelReady = () => existsSync(modelFile());

/**
 * Must run before the app is ready. Electron takes one list of private schemes,
 * so the voice-detection files' scheme (vadassets.ts) is registered here too.
 */
export const registerWakeScheme = () =>
  protocol.registerSchemesAsPrivileged(
    [SCHEME, VAD_SCHEME].map((scheme) => ({ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } })),
  );

let win: BrowserWindow | null = null;
let listen = false;
let onHeard: (text: string, confidence: number) => void = () => {};

const sendControl = () => win?.webContents.send("wake:control", listen);

/** What the wake listener heard and decided, for tuning. Kept small. */
const wakeLog = (text: string) => {
  if (process.env.AVA_WAKE_DEBUG) console.log("[wake]", text);
  try {
    const file = dataPath("wake.log");
    if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${text.slice(0, 500)}\n`);
  } catch {
    /* logging must never break listening */
  }
};

/**
 * "Ava" said alone: Vosk, limited to a few words, turns almost any short sound
 * into "eva" (3 Dec: about a dozen false wakes an hour at 0.3-1.0 confidence,
 * the same range as their real calls). So a lone name is only a candidate: the
 * wake window sends the ~2 s around it, Whisper (already running for their
 * speech) listens, and she wakes only if Whisper hears her name too.
 * Since 8 Dec "Hi Ava" goes through the same check: TV speech reached her as
 * "hi eva" at full confidence.
 */
const MAX_CLIP_BYTES = 16000 * 2 * 4 + 44; // 4 s of 16 kHz 16-bit mono
/** Without Whisper there is no second opinion, so a lone name must be this sure. */
const NAME_ALONE_WITHOUT_WHISPER = 0.8;
let confirming = false;
/** Whisper's hint for a second listen. Tested 8 Dec: real "Hi Ava" heard right, TV lines unchanged. */
const NAME_HINT = "Hi Ava. Hey Ava. Hello Ava.";
/** Quieter than this is room silence; with the hint, Whisper "hears" "Hey Ava" in pure silence. */
const MIN_LOUDNESS_DB = -60;

/** Loudness of a 16-bit mono WAV clip (44-byte header, as the wake window makes it), in dB below full scale. */
const loudness = (wav: ArrayBuffer) => {
  const samples = new Int16Array(wav, 44, Math.floor((wav.byteLength - 44) / 2));
  let sum = 0;
  for (const s of samples) sum += (s / 32768) ** 2;
  return 20 * Math.log10(Math.sqrt(sum / Math.max(1, samples.length)) + 1e-12);
};

/**
 * Whisper's second opinion before she wakes, for "Ava" alone and for "Hi Ava":
 * Vosk, forced into a few phrases, hears both in TV and video speech.
 */
const confirmName = async (text: string, conf: number, wav: ArrayBuffer) => {
  if (confirming) return;
  const greeting = text.includes(" ");
  if (!sttStatus().ready) {
    // No Whisper: "Hi Ava" wakes as before; a lone name must be very sure.
    if (greeting || conf >= NAME_ALONE_WITHOUT_WHISPER) onHeard(text, conf);
    else wakeLog(`ignored (name alone ${conf.toFixed(2)}, no Whisper to confirm)`);
    return;
  }
  const db = loudness(wav);
  if (db < MIN_LOUDNESS_DB) {
    wakeLog(`ignored (Vosk: "${text}", clip nearly silent at ${db.toFixed(0)} dB)`);
    return;
  }
  confirming = true;
  const started = Date.now();
  try {
    const said = await transcribe(wav);
    let ok = SAID_HER_NAME.test(said);
    let hinted = "";
    // One or two odd words that sound like it ("However", "Herr Eber") are often a quick
    // "Hi Ava" misheard: listen again with her name as a hint. Anything else is never
    // re-heard, because with the hint TV speech turns into "Hi Ava" (wakename.ts).
    if (!ok && mayBeHerNameMisheard(said)) {
      const again = await transcribe(wav, NAME_HINT);
      ok = SAID_HER_NAME.test(again);
      hinted = `, with the hint "${again}"`;
    }
    wakeLog(`whisper heard "${said}"${hinted} in ${Date.now() - started} ms (Vosk: "${text}", ${db.toFixed(0)} dB): ${ok ? "woke" : "ignored"}`);
    if (ok) onHeard(text, conf);
  } catch (err) {
    wakeLog(`whisper check failed (${err instanceof Error ? err.message : String(err)}): ignored`);
  } finally {
    confirming = false;
  }
};

const createWakeWindow = () => {
  if (win) return;
  win = new BrowserWindow({
    show: false,
    width: 200,
    height: 100,
    skipTaskbar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/wake.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // It must keep hearing while hidden.
      backgroundThrottling: false,
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.on("closed", () => (win = null));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("did-finish-load", sendControl);
  win.webContents.on("render-process-gone", (_e, d) => problem("wake", "down", `The "Hi Ava" listener stopped (${d.reason}).`));
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/wake.html`);
  else void win.loadFile(join(__dirname, "../renderer/wake.html"));
};

const destroyWakeWindow = () => {
  const w = win;
  win = null;
  w?.destroy();
};

/** Start or stop listening for "Hi Ava" from the current settings. */
export const applyWake = () => {
  if (!settings.wakeWord()) {
    healthy("wake");
    return destroyWakeWindow();
  }
  if (!wakeModelReady()) {
    problem("wake", "down", "\"Hi Ava\" needs its speech model: run scripts\\setup-wake-word.ps1 once.");
    return destroyWakeWindow();
  }
  createWakeWindow();
};

/** Listen only while Ava is idle, so her own voice can't wake her. */
export const setWakeListening = (on: boolean) => {
  if (on === listen) return;
  listen = on;
  sendControl();
};

export const initWake = (heard: (text: string, confidence: number) => void) => {
  onHeard = heard;
  // Serves exactly one file, the model, to the wake window's speech engine.
  protocol.handle(SCHEME, (req) => {
    const url = new URL(req.url);
    if (url.host !== "model" || url.pathname !== "/model.tar.gz" || !wakeModelReady()) return new Response("Not found", { status: 404 });
    const stream = Readable.toWeb(createReadStream(modelFile())) as unknown as ReadableStream;
    return new Response(stream, {
      headers: { "content-type": "application/gzip", "content-length": String(statSync(modelFile()).size), "access-control-allow-origin": "*" },
    });
  });
  const fromWake = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => Boolean(win && e.sender === win.webContents);
  ipcMain.on("wake:heard", (e, text: unknown, confidence: unknown, clip: unknown) => {
    if (!fromWake(e) || typeof text !== "string") return;
    const conf = Number(confidence) || 0;
    if (clip == null) return onHeard(text, conf);
    const wav = clip instanceof ArrayBuffer ? clip : ArrayBuffer.isView(clip) ? clip.buffer.slice(clip.byteOffset, clip.byteOffset + clip.byteLength) : null;
    if (wav && wav.byteLength <= MAX_CLIP_BYTES) void confirmName(text, conf, wav as ArrayBuffer);
  });
  ipcMain.on("wake:status", (e, state: unknown, detail: unknown) => {
    if (!fromWake(e)) return;
    if (process.env.AVA_WAKE_DEBUG) console.log("[wake] status", state, detail ?? "");
    if (state === "error") problem("wake", "down", typeof detail === "string" ? detail.slice(0, 300) : "The \"Hi Ava\" listener failed.");
    else if (state === "listening" || state === "paused") healthy("wake");
  });
  ipcMain.on("wake:log", (e, text: unknown) => {
    if (fromWake(e) && typeof text === "string") wakeLog(text);
  });
  // Development check: AVA_WAKE_TEST="a.wav;b.wav" feeds recordings instead of the microphone.
  ipcMain.handle("wake:test-audio", (e) => {
    const list = process.env.AVA_WAKE_TEST;
    if (!fromWake(e) || app.isPackaged || !list) return null;
    return list.split(";").map((f) => {
      const b = readFileSync(f.trim());
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    });
  });
  applyWake();
};
