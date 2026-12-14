import { app, BrowserWindow, Menu, screen, type Rectangle } from "electron";
import { join } from "node:path";
import type { Presence, WidgetSize } from "@shared/types";
import { healthIssues } from "./health";
import { saveWidgetPosition, settings, settingsView } from "./settings";

/**
 * The desktop widget: a small transparent window that shows only her hologram.
 * It holds no state of its own. The main window stays the engine (chat, voice,
 * microphone) and reports what she's doing; this window mirrors it and sends
 * clicks, holds and drags back.
 */

const SIZES: Record<WidgetSize, { width: number; height: number }> = {
  S: { width: 150, height: 185 },
  M: { width: 190, height: 235 },
  L: { width: 240, height: 295 },
};
const MARGIN = 24;

export interface WidgetHooks {
  icon: string;
  openMain: () => void;
  openSettings: () => void;
  hide: () => void;
  quit: () => void;
  isQuitting: () => boolean;
}

let widget: BrowserWindow | null = null;
let hooks: WidgetHooks | null = null;
let presence: Presence = { mood: "idle", speaking: false };
let drag: { cursor: { x: number; y: number }; bounds: Rectangle } | null = null;

export const widgetWindow = () => widget;

const size = () => SIZES[settings.widgetSize()];

/** Keeps the widget fully on a screen that exists; the saved spot if possible, else bottom-right of the main display. */
const placed = (want: { x: number; y: number } | undefined, s = size()): Rectangle => {
  const displays = screen.getAllDisplays();
  if (want) {
    const centre = { x: want.x + s.width / 2, y: want.y + s.height / 2 };
    const home = displays.find(({ workArea: a }) => centre.x >= a.x && centre.x < a.x + a.width && centre.y >= a.y && centre.y < a.y + a.height);
    if (home) {
      const a = home.workArea;
      return {
        x: Math.round(Math.min(Math.max(want.x, a.x), a.x + a.width - s.width)),
        y: Math.round(Math.min(Math.max(want.y, a.y), a.y + a.height - s.height)),
        ...s,
      };
    }
  }
  const a = screen.getPrimaryDisplay().workArea;
  return { x: a.x + a.width - s.width - MARGIN, y: a.y + a.height - s.height - MARGIN, ...s };
};

const reclamp = () => {
  if (!widget) return;
  const b = widget.getBounds();
  const next = placed({ x: b.x, y: b.y });
  widget.setBounds(next);
  if (next.x !== b.x || next.y !== b.y) saveWidgetPosition(next);
};

/** While they're called her ("Hi Ava") she stays in front, whatever the on-top setting. */
let summoned = false;

const applyOnTop = () => {
  if (!widget) return;
  if (summoned) return widget.setAlwaysOnTop(true, "screen-saver");
  // Not "floating": on Windows Electron tucks those levels in just under the taskbar, and when
  // the taskbar itself isn't topmost (as on this PC) the window silently loses topmost.
  if (settings.widgetOnTop()) widget.setAlwaysOnTop(true, "pop-up-menu");
  else widget.setAlwaysOnTop(false);
};

const createWidget = () => {
  if (widget || !hooks) return;
  const bounds = placed(settings.widgetPosition());
  widget = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    title: "Ava",
    icon: hooks.icon,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  widget.once("ready-to-show", () => {
    widget?.showInactive();
    applyOnTop();
  });
  widget.on("close", (e) => {
    if (!hooks?.isQuitting()) {
      e.preventDefault();
      hooks?.hide();
    }
  });
  widget.on("closed", () => {
    widget = null;
    drag = null;
  });
  widget.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  widget.webContents.on("will-navigate", (e) => e.preventDefault());
  // A widget that loads late (or reloads) starts from what she's doing now.
  widget.webContents.on("did-finish-load", () => {
    widget?.webContents.send("widget:settings", settingsView());
    widget?.webContents.send("presence", presence);
    widget?.webContents.send("health", healthIssues());
  });

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void widget.loadURL(`${process.env.ELECTRON_RENDERER_URL}#widget`);
  else void widget.loadFile(join(__dirname, "../renderer/index.html"), { hash: "widget" });
};

const destroyWidget = () => {
  if (!widget) return;
  const w = widget;
  widget = null;
  w.destroy();
};

/** Show or hide the widget, resize it and set its layer from the current settings. */
export const applyWidgetSettings = () => {
  if (!settings.showWidget()) return destroyWidget();
  if (!widget) return createWidget();
  applyOnTop();
  const s = size();
  const b = widget.getBounds();
  if (b.width !== s.width || b.height !== s.height) {
    // Grow or shrink around her feet, so she stays where they put her.
    widget.setBounds(placed({ x: b.x + (b.width - s.width) / 2, y: b.y + b.height - s.height }, s));
    saveWidgetPosition(widget.getBounds());
  }
  widget.webContents.send("widget:settings", settingsView());
};

/**
 * "Hi Ava": bring her widget out in front of everything (even a full-screen app)
 * without taking the keyboard from what they're doing. Returns false when the widget
 * is switched off, so the caller can show the main window instead.
 */
export const summonWidget = () => {
  if (!settings.showWidget()) return false;
  summoned = true;
  if (!widget) {
    createWidget();
    return true;
  }
  if (widget.isMinimized()) widget.restore();
  widget.showInactive();
  applyOnTop();
  widget.moveTop();
  return true;
};

/** The main window says what she's doing; the widget mirrors it. */
export const relayPresence = (p: Presence) => {
  // Back to idle after being called: her usual layer again.
  if (summoned && p.mood === "idle" && !p.speaking) {
    summoned = false;
    applyOnTop();
  }
  presence = p;
  widget?.webContents.send("presence", p);
};

/** Her voice loudness, passed through as is (-1 means "can't measure": the hologram then uses a talking rhythm). */
export const relayLevel = (level: number) => widget?.webContents.send("presence:level", level);

export const isWidgetSender = (id: number) => widget?.webContents.id === id;

/** (dx, dy): how far the pointer moved before the drag was recognised, so she doesn't lag behind it. */
export const dragStart = (dx = 0, dy = 0) => {
  if (!widget) return;
  const c = screen.getCursorScreenPoint();
  drag = { cursor: { x: c.x - Math.max(-50, Math.min(50, dx)), y: c.y - Math.max(-50, Math.min(50, dy)) }, bounds: widget.getBounds() };
};

/** Follows the cursor. setBounds with a fixed size, so the window can't creep larger on scaled displays. */
export const dragMove = () => {
  if (!widget || !drag) return;
  const c = screen.getCursorScreenPoint();
  const { width, height } = size();
  widget.setBounds({ x: drag.bounds.x + c.x - drag.cursor.x, y: drag.bounds.y + c.y - drag.cursor.y, width, height });
};

export const dragEnd = () => {
  if (!widget || !drag) return;
  drag = null;
  reclamp();
  saveWidgetPosition(widget.getBounds());
};

export const setPassThrough = (on: boolean) => {
  if (!widget || drag) return;
  widget.setIgnoreMouseEvents(on, { forward: true });
};

export const popupMenu = () => {
  if (!widget || !hooks) return;
  const h = hooks;
  widget.setIgnoreMouseEvents(false);
  // Anything wrong comes first, so the reason for a warning dot is one right-click away.
  const issues = healthIssues().map((i) => ({ label: `${i.level === "down" ? "⛔" : "⚠"}  ${i.text}`.slice(0, 90), click: h.openMain }));
  Menu.buildFromTemplate([
    ...issues,
    ...(issues.length ? [{ type: "separator" as const }] : []),
    { label: "Open Ava", click: h.openMain },
    { label: "Hide widget", click: h.hide },
    { label: "Settings", click: h.openSettings },
    { type: "separator" },
    { label: "Quit Ava", click: h.quit },
  ]).popup({ window: widget });
};

export const initWidget = (h: WidgetHooks) => {
  hooks = h;
  // A monitor unplugged or rearranged: bring her back on screen.
  screen.on("display-removed", reclamp);
  screen.on("display-metrics-changed", reclamp);
  applyWidgetSettings();
};
