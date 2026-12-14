import { contextBridge, ipcRenderer } from "electron";
import type { AvaApi, ChatEvent, HealthIssue, Presence, ReminderEvent, SettingsView } from "@shared/types";

const on = <T>(channel: string, listener: (value: T) => void) => {
  const handler = (_e: unknown, value: T) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => void ipcRenderer.removeListener(channel, handler);
};

const api: AvaApi = {
  chat: {
    send: (text, spoken) => ipcRenderer.invoke("chat:send", text, spoken === true),
    timing: (t) => ipcRenderer.send("chat:timing", t),
    onReminder: (listener) => on<ReminderEvent>("reminder", listener),
    stop: () => ipcRenderer.invoke("chat:stop"),
    history: () => ipcRenderer.invoke("chat:history"),
    newConversation: () => ipcRenderer.invoke("chat:new"),
    onEvent: (listener) => on<ChatEvent>("chat:event", listener),
  },
  approval: { answer: (id, approved) => ipcRenderer.invoke("approval:answer", id, approved) },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    set: (patch) => ipcRenderer.invoke("settings:set", patch),
    openMemory: () => ipcRenderer.invoke("settings:openMemory"),
    openDataFolder: () => ipcRenderer.invoke("settings:openData"),
    onChanged: (listener) => on<SettingsView>("settings:changed", listener),
  },
  voice: {
    list: () => ipcRenderer.invoke("voice:list"),
    speak: (text, lang, fine) => ipcRenderer.invoke("voice:speak", text, lang, fine === true),
  },
  stt: {
    status: () => ipcRenderer.invoke("stt:status"),
    transcribe: (wav) => ipcRenderer.invoke("stt:transcribe", wav),
  },
  window: {
    minimize: () => ipcRenderer.invoke("window:minimize"),
    close: () => ipcRenderer.invoke("window:close"),
    show: () => ipcRenderer.invoke("window:show"),
    onPushToTalk: (listener) => on<boolean>("ptt", listener),
    onPushToTalkHold: (listener) => on<boolean>("ptt:hold", listener),
    onOpenSettings: (listener) => on<void>("ui:open-settings", () => listener()),
    onWake: (listener) => on<void>("wake", () => listener()),
    onCursor: (listener) => on<{ x: number; y: number }>("cursor", listener),
    onVisible: (listener) => on<boolean>("window:visible", listener),
    reportPresence: (presence) => ipcRenderer.send("presence", presence),
    reportLevel: (level) => ipcRenderer.send("presence:level", level),
  },
  health: {
    get: () => ipcRenderer.invoke("health:get"),
    onChange: (listener) => on<HealthIssue[]>("health", listener),
    report: (id, level, text) => ipcRenderer.send("health:report", id, level, text),
  },
  widget: {
    onPresence: (listener) => on<Presence>("presence", listener),
    onLevel: (listener) => on<number>("presence:level", listener),
    onSettings: (listener) => on<SettingsView>("widget:settings", listener),
    hold: (down) => ipcRenderer.send("widget:hold", down === true),
    dragStart: (dx, dy) => ipcRenderer.send("widget:drag-start", dx, dy),
    drag: () => ipcRenderer.send("widget:drag"),
    dragEnd: () => ipcRenderer.send("widget:drag-end"),
    passThrough: (on) => ipcRenderer.send("widget:pass-through", on === true),
    menu: () => ipcRenderer.send("widget:menu"),
  },
};

contextBridge.exposeInMainWorld("ava", api);
