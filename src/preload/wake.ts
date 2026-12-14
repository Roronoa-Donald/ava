import { contextBridge, ipcRenderer } from "electron";
import type { WakeBridge } from "@shared/types";

/** Preload of the hidden wake-word window: only what listening for "Hi Ava" needs. */
const bridge: WakeBridge = {
  modelUrl: "ava-wake://model/model.tar.gz",
  heard: (text, confidence, clip) => ipcRenderer.send("wake:heard", String(text), Number(confidence), clip instanceof ArrayBuffer ? clip : null),
  status: (state, detail) => ipcRenderer.send("wake:status", state, detail),
  onControl: (listener) => {
    const handler = (_e: unknown, listen: boolean) => listener(listen === true);
    ipcRenderer.on("wake:control", handler);
    return () => void ipcRenderer.removeListener("wake:control", handler);
  },
  testAudio: () => ipcRenderer.invoke("wake:test-audio"),
  log: (text) => ipcRenderer.send("wake:log", String(text)),
};

contextBridge.exposeInMainWorld("wake", bridge);
