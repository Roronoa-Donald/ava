import { app, BrowserWindow, globalShortcut, ipcMain, Menu, nativeImage, Notification, screen, session, shell, Tray } from "electron";
import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import icon from "../../resources/icon.png?asset";
import type { ChatEvent, Presence, ReminderEvent, SettingsPatch } from "@shared/types";
import { answerApproval, chatHistory, sendChat, stopChat } from "./chat";
import { endConversation } from "./conversation";
import { healthIssues, healthy, onHealthChanged, problem, watchLag } from "./health";
import { applyWake, initWake, registerWakeScheme, setWakeListening } from "./wake";
import { playDemo, selfTest } from "./devcheck";
import { memoryFile } from "./memory";
import { type Reminder, startReminders, stopReminders } from "./reminders";
import { DATA_DIR, dataPath, ensureDataDirs } from "./paths";
import { onSettingsChanged, settings, settingsView, unlockSecrets, updateSettings } from "./settings";
import { serveVadAssets } from "./vadassets";
import { sttStatus, stopStt, transcribe, warmStt } from "./stt";
import { stopLocalVoice, warmLocalVoice } from "./localvoice";
import { listVoices, speakText, voiceEngine } from "./voice";
import {
  applyWidgetSettings,
  dragEnd,
  dragMove,
  dragStart,
  initWidget,
  isWidgetSender,
  popupMenu,
  summonWidget,
  relayLevel,
  relayPresence,
  setPassThrough,
  widgetWindow,
} from "./widget";

// Keep Chromium's own files (cache, local storage) on D: with the rest of her data.
ensureDataDirs();
app.setPath("userData", dataPath("electron"));
app.setAppUserModelId("com.mateichebeleu.ava");
registerWakeScheme();

// Development check: AVA_FAKE_MIC=<file.wav> makes the microphone play that file
// (on a loop), to test listening and talking over her without a real voice.
if (!app.isPackaged && process.env.AVA_FAKE_MIC) {
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-file-for-fake-audio-capture", process.env.AVA_FAKE_MIC);
}

const SHOW_HOTKEY = "Control+Alt+A";
const TALK_HOTKEY = "Control+Alt+Space";
/** Passed by Windows at sign-in: start quietly, with only the widget on screen. */
const HIDDEN_FLAG = "--hidden";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let talking = false;
/** She's doing nothing (not thinking, listening or speaking): the only time "Hi Ava" is heard. */
let idle = true;
let launchHidden = process.argv.includes(HIDDEN_FLAG);

if (!process.env.AVA_SELFTEST && !app.requestSingleInstanceLock()) app.quit();
// A second copy started at sign-in stays quiet; one they open themselves brings her window up.
app.on("second-instance", (_e, argv) => {
  if (!argv.includes(HIDDEN_FLAG)) showWindow();
});

const showWindow = () => {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
};

/**
 * Start with Windows: a shortcut in their Startup folder. Only for the installed app
 * (in development it would point at electron.exe). Not the registry Run list: on
 * 2026-12-02 Windows skipped her entry there at sign-in without a word, while it
 * ran every other app in the list. If they switch the shortcut off in Windows'
 * Startup apps page, Windows keeps that choice; this never overrides it.
 */
const STARTUP_SHORTCUT = join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Ava.lnk");
const applyStartup = () => {
  if (!app.isPackaged) return;
  // The old Run entry goes, so she never starts twice.
  app.setLoginItemSettings({ openAtLogin: false });
  try {
    if (!settings.startWithWindows()) return rmSync(STARTUP_SHORTCUT, { force: true });
    const ok = shell.writeShortcutLink(STARTUP_SHORTCUT, existsSync(STARTUP_SHORTCUT) ? "replace" : "create", {
      target: process.execPath,
      args: HIDDEN_FLAG,
      cwd: dirname(process.execPath),
      description: "Ava, your voice assistant",
      appUserModelId: "com.mateichebeleu.ava",
    });
    if (ok) healthy("startup");
    else problem("startup", "down", "Couldn't set Ava to start with Windows.");
  } catch (e) {
    problem("startup", "down", `Couldn't set Ava to start with Windows: ${(e as Error).message}`);
  }
};

const createWindow = () => {
  win = new BrowserWindow({
    width: 600,
    height: 920,
    minWidth: 440,
    minHeight: 660,
    frame: false,
    backgroundColor: "#04060b",
    title: "Ava",
    icon,
    show: false,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      // She keeps working while hidden (the widget drives her): voice, microphone, timers.
      backgroundThrottling: false,
      // Started hidden at sign-in, the window never gets a click; she must still be able to speak.
      autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.once("ready-to-show", () => {
    if (launchHidden) launchHidden = false;
    else win?.show();
  });
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on("closed", () => (win = null));
  // She stops drawing while her window is out of sight.
  const visibility = () => win?.webContents.send("window:visible", Boolean(win?.isVisible() && !win.isMinimized()));
  for (const ev of ["show", "hide", "minimize", "restore"] as const) win.on(ev as "show", visibility);
  win.webContents.on("did-finish-load", visibility);
  // Links open in their browser, never inside Ava.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());

  // Development check: AVA_LOG_RENDERER=1 prints the window's console here.
  if (!app.isPackaged && process.env.AVA_LOG_RENDERER) win.webContents.on("console-message", (e) => console.log(`[renderer ${e.level}] ${e.message}`));
  // AVA_DEMO_DELAY_MS: wait longer, e.g. until her own voice has loaded (about 20 s).
  const demoDelay = Number(process.env.AVA_DEMO_DELAY_MS) || 1200;
  if (!app.isPackaged && process.env.AVA_DEMO) win.webContents.once("did-finish-load", () => setTimeout(() => win && void playDemo(win), demoDelay));

  // Development check: AVA_SNAPSHOT=<file.png> saves a picture of the real window
  // a few seconds after it opens (after running AVA_SNAPSHOT_JS, if given).
  const snapshot = process.env.AVA_SNAPSHOT;
  if (snapshot && !app.isPackaged) {
    win.webContents.once("did-finish-load", () =>
      setTimeout(async () => {
        if (!win) return;
        if (process.env.AVA_SNAPSHOT_JS) await win.webContents.executeJavaScript(process.env.AVA_SNAPSHOT_JS).catch((e) => console.error(e));
        await new Promise((r) => setTimeout(r, Number(process.env.AVA_SNAPSHOT_WAIT || 1500)));
        writeFileSync(snapshot, (await win.webContents.capturePage()).toPNG());
        console.log("snapshot saved", snapshot);
      }, 3500),
    );
  }

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, "../renderer/index.html"));
};

/** To the main window only. */
const send = (channel: string, payload: unknown) => win?.webContents.send(channel, payload);
/** To the main window and the widget. */
const broadcast = (channel: string, payload: unknown) => {
  send(channel, payload);
  widgetWindow()?.webContents.send(channel, payload);
};

/**
 * The cursor, for her eyes: polled 20 times a second, sent only when it moved and
 * only to windows that are on screen. Costs next to nothing.
 */
const followCursor = () => {
  let last = { x: NaN, y: NaN };
  setInterval(() => {
    const targets = [win, widgetWindow()].filter((w): w is BrowserWindow => Boolean(w && !w.isDestroyed() && w.isVisible() && !w.isMinimized()));
    if (!targets.length) return;
    const p = screen.getCursorScreenPoint();
    if (Math.abs(p.x - last.x) < 2 && Math.abs(p.y - last.y) < 2) return;
    last = p;
    for (const w of targets) w.webContents.send("cursor", p);
  }, 50);
};

const quit = () => {
  quitting = true;
  app.quit();
};
const setWidgetShown = (on: boolean) => void updateSettings({ showWidget: on });
const openSettings = () => {
  showWindow();
  send("ui:open-settings", undefined);
};

const trayMenu = () =>
  Menu.buildFromTemplate([
    { label: `Show Ava   (${SHOW_HOTKEY.replace("Control", "Ctrl")})`, click: showWindow },
    { label: `Talk   (${TALK_HOTKEY.replace("Control", "Ctrl")})`, click: () => togglePushToTalk() },
    { label: settings.showWidget() ? "Hide widget" : "Show widget", click: () => setWidgetShown(!settings.showWidget()) },
    { type: "separator" },
    { label: "Open data folder", click: () => void shell.openPath(DATA_DIR) },
    { label: "Quit Ava", click: quit },
  ]);

const createTray = () => {
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }));
  tray.setToolTip("Ava");
  tray.setContextMenu(trayMenu());
  tray.on("click", showWindow);
};

const togglePushToTalk = () => {
  showWindow();
  talking = !talking;
  send("ptt", talking);
};

const registerIpc = () => {
  const emit = (e: ChatEvent) => {
    // A change waits for their click: make sure the card is on screen, even if they asked from the widget.
    if (e.type === "approval") showWindow();
    broadcast("chat:event", e);
  };
  ipcMain.handle("chat:send", (_e, text: unknown, spoken: unknown) =>
    typeof text === "string" ? sendChat(text.slice(0, 20_000), emit, { spoken: spoken === true }) : undefined,
  );
  // How long a spoken turn took, step by step: the numbers for tuning her speed.
  ipcMain.on("chat:timing", (_e, t: unknown) => {
    const v = (t ?? {}) as Record<string, unknown>;
    const ms = (k: string) => (typeof v[k] === "number" && Number.isFinite(v[k]) ? Math.round(v[k] as number) : "-");
    try {
      appendFileSync(
        dataPath("voice-timings.log"),
        `${new Date().toISOString()}\theard ${ms("heard")}\tfirst word ${ms("firstWord")}\tfirst sound ${ms("firstSound")}\tdone ${ms("done")}\ttools ${ms("tools")}\n`,
      );
    } catch {
      /* a log must never break her */
    }
  });
  ipcMain.handle("chat:stop", () => stopChat());
  ipcMain.handle("chat:history", () => chatHistory());
  ipcMain.handle("chat:new", () => {
    stopChat();
    endConversation();
  });
  ipcMain.handle("approval:answer", (_e, id: unknown, ok: unknown) => {
    if (typeof id === "string") answerApproval(id, ok === true);
  });
  ipcMain.handle("settings:get", () => settingsView());
  ipcMain.handle("settings:set", (_e, patch: SettingsPatch) => updateSettings(patch ?? {}));
  ipcMain.handle("settings:openMemory", () => shell.openPath(memoryFile()));
  ipcMain.handle("settings:openData", () => shell.openPath(DATA_DIR));
  ipcMain.handle("voice:list", () => listVoices());
  ipcMain.handle("voice:speak", (_e, text: unknown, lang: unknown, fine: unknown) =>
    typeof text === "string" ? speakText(text, lang === "ro" || lang === "en" ? lang : undefined, fine === true) : null,
  );
  ipcMain.handle("stt:status", () => sttStatus());
  ipcMain.handle("stt:transcribe", (_e, wav: unknown) => {
    if (!(wav instanceof ArrayBuffer) && !ArrayBuffer.isView(wav)) throw new Error("Expected audio.");
    talking = false;
    const buf = wav instanceof ArrayBuffer ? wav : (wav as Uint8Array).buffer;
    return transcribe(buf as ArrayBuffer);
  });
  ipcMain.handle("window:minimize", () => win?.minimize());
  ipcMain.handle("window:close", () => win?.hide());
  ipcMain.handle("window:show", () => showWindow());
  ipcMain.handle("health:get", () => healthIssues());
  // The windows can report only their own parts: the microphone and the wake word.
  ipcMain.on("health:report", (_e, id: unknown, level: unknown, text: unknown) => {
    if (id !== "mic" && id !== "wake") return;
    if (level === null) return healthy(id);
    if ((level === "slow" || level === "down") && typeof text === "string") problem(id, level, text.slice(0, 300));
  });
  ipcMain.on("ptt:state", (_e, down: unknown) => (talking = down === true));

  // The main window reports what she's doing; only it may.
  ipcMain.on("presence", (e, p: Presence) => {
    if (e.sender !== win?.webContents || !p || typeof p.mood !== "string") return;
    relayPresence({ mood: p.mood, speaking: p.speaking === true });
    // "Hi Ava" is only listened for while she's idle: never while she talks or listens.
    idle = p.mood === "idle" && p.speaking !== true;
    setWakeListening(idle);
  });
  ipcMain.on("presence:level", (e, level: unknown) => {
    if (e.sender === win?.webContents && typeof level === "number" && Number.isFinite(level)) relayLevel(level);
  });

  // From the widget only: hold to talk, drag, click-through, its menu.
  const fromWidget = (e: Electron.IpcMainEvent) => isWidgetSender(e.sender.id);
  ipcMain.on("widget:hold", (e, down: unknown) => {
    if (!fromWidget(e)) return;
    send("ptt:hold", down === true);
  });
  ipcMain.on("widget:drag-start", (e, dx: unknown, dy: unknown) => fromWidget(e) && dragStart(Number(dx) || 0, Number(dy) || 0));
  ipcMain.on("widget:drag", (e) => fromWidget(e) && dragMove());
  ipcMain.on("widget:drag-end", (e) => fromWidget(e) && dragEnd());
  ipcMain.on("widget:pass-through", (e, on: unknown) => fromWidget(e) && setPassThrough(on === true));
  ipcMain.on("widget:menu", (e) => fromWidget(e) && popupMenu());
};

app.whenReady().then(async () => {
  // Her keys, decrypted before anything can ask for them.
  await unlockSecrets();
  if (!app.isPackaged && process.env.AVA_SELFTEST) {
    await selfTest().catch((e) => console.error("selftest failed", e));
    app.exit(0);
    return;
  }
  // The window may use the microphone (for talking to her) and nothing else.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(permission === "media"));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === "media");
  registerIpc();
  serveVadAssets();
  applyStartup();
  createWindow();
  createTray();
  followCursor();
  watchLag();
  onHealthChanged(() => {
    const issues = healthIssues();
    broadcast("health", issues);
    tray?.setToolTip(issues.length ? `Ava: ${issues[0].text}`.slice(0, 127) : "Ava");
  });
  initWidget({ icon, openMain: showWindow, openSettings, hide: () => setWidgetShown(false), quit, isQuitting: () => quitting });
  let lastWake = 0;
  initWake((text, confidence) => {
    const now = Date.now();
    if (process.env.AVA_WAKE_DEBUG) console.log("[wake] heard", text, confidence.toFixed(2), idle ? "" : "(busy, ignored)");
    // Ignore it while she's busy, and twice within a few seconds.
    if (!settings.wakeWord() || !idle || now - lastWake < 4000) return;
    lastWake = now;
    // Come forward: the widget in front of everything, or her window if the widget is off.
    if (!summonWidget()) showWindow();
    send("wake", undefined);
  });
  onSettingsChanged(() => {
    applyStartup();
    applyWidgetSettings();
    applyWake();
    applyVoiceEngine();
    tray?.setContextMenu(trayMenu());
    send("settings:changed", settingsView());
  });
  globalShortcut.register(SHOW_HOTKEY, () => (win?.isVisible() && win.isFocused() ? win.hide() : showWindow()));
  globalShortcut.register(TALK_HOTKEY, togglePushToTalk);
  warmStt();
  applyVoiceEngine();
  // Reminders start once her window can speak; missed ones wait a little longer, for her voice to load.
  win?.webContents.once("did-finish-load", () => setTimeout(() => startReminders(fireReminder), 3_000));
});

/** A reminder or timer is due: a Windows notification, she comes forward, and her window says it. */
const fireReminder = (r: Reminder, missed: boolean, late: boolean) => {
  const when = new Date(r.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const note = new Notification({ title: r.timer ? "Ava: timer" : "Ava: reminder", body: missed || late ? `${r.text} (was due at ${when})` : r.text, icon });
  note.on("click", showWindow);
  note.show();
  if (!summonWidget()) showWindow();
  const event: ReminderEvent = { text: r.text, timer: Boolean(r.timer), missed, late, at: r.at };
  setTimeout(() => send("reminder", event), missed ? 20_000 : 0);
};

/** Her own voice stays loaded (about 2-4 GB of graphics memory) only while it is the engine in use. */
const applyVoiceEngine = () => (voiceEngine() === "local" ? warmLocalVoice() : stopLocalVoice());

app.on("before-quit", () => (quitting = true));
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopStt();
  stopLocalVoice();
  stopReminders();
});
app.on("window-all-closed", () => {
  /* stays in the tray */
});
