import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { app } from "electron";

/**
 * Ava's folder: the project folder in development, and also for the packaged
 * app in release\win-unpacked (two levels up). An installed copy elsewhere
 * keeps its folders beside Ava.exe. Nothing goes to Electron's default
 * AppData folder; the AVA_*_DIR variables move any of them.
 */
const appRoot = () => {
  if (!app?.isPackaged) return app?.getAppPath?.() ?? process.cwd();
  const exeDir = dirname(process.execPath);
  const project = resolve(exeDir, "..", "..");
  return existsSync(join(project, "package.json")) ? project : exeDir;
};
export const APP_ROOT = appRoot();

/** Everything Ava keeps: settings, memory, conversations, her private profile. */
export const DATA_DIR = process.env.AVA_DATA_DIR || join(APP_ROOT, "data");

/** whisper.cpp binary and model folder. */
export const STT_DIR = process.env.AVA_STT_DIR || join(APP_ROOT, "stt");

/** The offline speech model that hears "Hi Ava" (scripts\setup-wake-word.ps1). */
export const WAKE_DIR = process.env.AVA_WAKE_DIR || join(APP_ROOT, "wake");

/** Her own voice: OmniVoice's Python, model and cache (scripts\setup-local-voice.ps1). */
export const TTS_DIR = process.env.AVA_TTS_DIR || join(APP_ROOT, "tts");

export const dataPath =(...parts: string[]) => join(DATA_DIR, ...parts);

export const ensureDataDirs = () => {
  for (const dir of [DATA_DIR, dataPath("conversations"), dataPath("electron")]) mkdirSync(dir, { recursive: true });
};
