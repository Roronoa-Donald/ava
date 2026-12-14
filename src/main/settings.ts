import { app, safeStorage } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Brain, SettingsPatch, SettingsView, VoiceEngine, WidgetSize } from "@shared/types";
import { localVoiceReady } from "./localvoice";
import { join } from "node:path";
import { DATA_DIR, dataPath, WAKE_DIR } from "./paths";
import { profile } from "./profile";

/**
 * Settings live in data/settings.json. Secrets (API keys, private calendar
 * addresses) are encrypted with Windows DPAPI through Electron's safeStorage,
 * so the file is useless on another account or PC. The window can write keys
 * but never read them back.
 */

interface Stored {
  anthropicKey?: string; // encrypted, base64
  elevenLabsKey?: string; // encrypted, base64
  calendarUrls?: string; // encrypted JSON array, base64
  voiceId?: string;
  voiceName?: string;
  speakReplies?: boolean;
  tasksFiles?: string[];
  sttLanguage?: string;
  startWithWindows?: boolean;
  showWidget?: boolean;
  widgetOnTop?: boolean;
  widgetSize?: WidgetSize;
  widgetPosition?: { x: number; y: number };
  wakeWord?: boolean;
  bargeIn?: boolean;
  voiceEngine?: VoiceEngine;
  quietStart?: string;
  quietEnd?: string;
  brain?: Brain;
  localModel?: string;
}

const FILE = dataPath("settings.json");
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const MODEL_NAME = /^[\w.\-/]+(:[\w.\-]+)?$/;
let cache: Stored | null = null;

const load = (): Stored => {
  if (cache) return cache;
  try {
    cache = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, "utf8")) as Stored) : {};
  } catch {
    cache = {};
  }
  return cache;
};

const save = (s: Stored) => {
  cache = s;
  writeFileSync(FILE, JSON.stringify(s, null, 2), "utf8");
};

const seal = async (plain: string) => {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("Windows encryption is not available, so keys can't be stored safely.");
  return (await safeStorage.encryptStringAsync(plain)).toString("base64");
};

type SecretKey = "anthropicKey" | "elevenLabsKey" | "calendarUrls";
const SECRET_KEYS: SecretKey[] = ["anthropicKey", "elevenLabsKey", "calendarUrls"];
/**
 * The keys, decrypted once (Electron's decryption is asynchronous) and kept in
 * the main process only: they never reach a window. Filled by unlockSecrets at
 * launch and refreshed whenever a key is saved.
 */
const unlocked: Partial<Record<SecretKey, string>> = {};

/** Decrypts the stored keys; re-encrypts any that Windows says need it. Call once the app is ready. */
export const unlockSecrets = async () => {
  const stored = load();
  for (const key of SECRET_KEYS) {
    const sealed = stored[key];
    if (!sealed) {
      delete unlocked[key];
      continue;
    }
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(sealed, "base64"));
      unlocked[key] = result;
      if (shouldReEncrypt) save({ ...load(), [key]: await seal(result) });
    } catch {
      unlocked[key] = "";
    }
  }
};

export const secrets = {
  anthropicKey: () => unlocked.anthropicKey || process.env.ANTHROPIC_API_KEY || "",
  elevenLabsKey: () => unlocked.elevenLabsKey || process.env.ELEVENLABS_API_KEY || "",
  calendarUrls: (): string[] => {
    // Development checks only: a test calendar instead of their real ones.
    if (!app.isPackaged && process.env.AVA_TEST_CALENDARS) return process.env.AVA_TEST_CALENDARS.split(";");
    const raw = unlocked.calendarUrls;
    try {
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  },
};

export const settings = {
  voiceId: () => load().voiceId || process.env.ELEVENLABS_VOICE_ID || "",
  speakReplies: () => load().speakReplies ?? true,
  tasksFiles: () => load().tasksFiles ?? [],
  sttLanguage: () => load().sttLanguage || "auto",
  startWithWindows: () => load().startWithWindows ?? true,
  showWidget: () => load().showWidget ?? true,
  widgetOnTop: () => load().widgetOnTop ?? true,
  widgetSize: (): WidgetSize => (["S", "M", "L"].includes(load().widgetSize ?? "") ? load().widgetSize! : "M"),
  widgetPosition: () => load().widgetPosition,
  /** Listen for "Hi Ava" all the time (on this PC only). */
  wakeWord: () => load().wakeWord ?? true,
  /** Talking over her makes her stop and listen (voice detection while she speaks). */
  bargeIn: () => load().bargeIn ?? true,
  /** Her own voice first by default; it falls back when it is not installed or fails. */
  /** Quiet hours ("HH:MM"): reminders wait until they end. The same time twice turns them off. */
  quietStart: () => (HHMM.test(load().quietStart ?? "") ? load().quietStart! : "23:00"),
  quietEnd: () => (HHMM.test(load().quietEnd ?? "") ? load().quietEnd! : "08:00"),
  voiceEngine: (): VoiceEngine => (["local", "elevenlabs", "windows"].includes(load().voiceEngine ?? "") ? load().voiceEngine! : "local"),
  /** Local (their GPU, free; real jobs go to Claude Code on their subscription) unless they pick the paid Claude API. */
  brain: (): Brain => (load().brain === "claude" ? "claude" : "local"),
  localModel: () => (MODEL_NAME.test(load().localModel ?? "") ? load().localModel! : "qwen3:8b"),
};

/** Saves where the widget was dragged to (no change event: nothing else depends on it). */
export const saveWidgetPosition = (pos: { x: number; y: number }) => {
  if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
  save({ ...load(), widgetPosition: { x: Math.round(pos.x), y: Math.round(pos.y) } });
};

export const settingsView = (): SettingsView => {
  const s = load();
  return {
    hasAnthropicKey: Boolean(secrets.anthropicKey()),
    ownerName: profile.ownerName,
    hasElevenLabsKey: Boolean(secrets.elevenLabsKey()),
    voiceId: settings.voiceId(),
    voiceName: s.voiceName || "",
    speakReplies: settings.speakReplies(),
    calendarUrlCount: secrets.calendarUrls().length,
    tasksFiles: settings.tasksFiles(),
    sttLanguage: settings.sttLanguage(),
    startWithWindows: settings.startWithWindows(),
    showWidget: settings.showWidget(),
    widgetOnTop: settings.widgetOnTop(),
    widgetSize: settings.widgetSize(),
    wakeWord: settings.wakeWord(),
    bargeIn: settings.bargeIn(),
    wakeReady: existsSync(join(WAKE_DIR, "model.tar.gz")),
    voiceEngine: settings.voiceEngine(),
    quietStart: settings.quietStart(),
    quietEnd: settings.quietEnd(),
    brain: settings.brain(),
    localModel: settings.localModel(),
    localVoiceReady: localVoiceReady(),
    dataDir: DATA_DIR,
  };
};

const listeners = new Set<() => void>();
export const onSettingsChanged = (fn: () => void) => listeners.add(fn);

export const updateSettings = async (patch: SettingsPatch): Promise<SettingsView> => {
  const s = { ...load() };
  const setSecret = async (key: SecretKey, value?: string) => {
    if (value === undefined) return;
    const v = value.trim();
    if (v) {
      s[key] = await seal(v);
      unlocked[key] = v;
    } else {
      delete s[key];
      delete unlocked[key];
    }
  };
  await setSecret("anthropicKey", patch.anthropicKey);
  await setSecret("elevenLabsKey", patch.elevenLabsKey);
  if (patch.calendarUrls !== undefined) {
    const urls = patch.calendarUrls.map((u) => u.trim()).filter(Boolean);
    await setSecret("calendarUrls", urls.length ? JSON.stringify(urls) : "");
  }
  if (patch.voiceId !== undefined) s.voiceId = patch.voiceId;
  if (patch.voiceName !== undefined) s.voiceName = patch.voiceName;
  if (patch.speakReplies !== undefined) s.speakReplies = patch.speakReplies;
  if (patch.tasksFiles !== undefined) s.tasksFiles = patch.tasksFiles.map((f) => f.trim()).filter(Boolean);
  if (patch.sttLanguage !== undefined) s.sttLanguage = patch.sttLanguage;
  if (patch.startWithWindows !== undefined) s.startWithWindows = patch.startWithWindows === true;
  if (patch.showWidget !== undefined) s.showWidget = patch.showWidget === true;
  if (patch.widgetOnTop !== undefined) s.widgetOnTop = patch.widgetOnTop === true;
  if (patch.widgetSize !== undefined && ["S", "M", "L"].includes(patch.widgetSize)) s.widgetSize = patch.widgetSize;
  if (patch.wakeWord !== undefined) s.wakeWord = patch.wakeWord === true;
  if (patch.bargeIn !== undefined) s.bargeIn = patch.bargeIn === true;
  if (patch.voiceEngine !== undefined && ["local", "elevenlabs", "windows"].includes(patch.voiceEngine)) s.voiceEngine = patch.voiceEngine;
  if (patch.quietStart !== undefined && HHMM.test(patch.quietStart)) s.quietStart = patch.quietStart;
  if (patch.quietEnd !== undefined && HHMM.test(patch.quietEnd)) s.quietEnd = patch.quietEnd;
  if (patch.brain !== undefined && ["local", "claude"].includes(patch.brain)) s.brain = patch.brain;
  if (patch.localModel !== undefined && MODEL_NAME.test(patch.localModel)) s.localModel = patch.localModel;
  save(s);
  for (const fn of listeners) fn();
  return settingsView();
};
