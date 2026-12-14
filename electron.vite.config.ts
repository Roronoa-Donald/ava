import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import type { Plugin } from "vite";

/**
 * The files Silero voice detection loads at run time (the model, its audio
 * worklet and the WebAssembly runtime), copied beside the renderer as vad/.
 * The main process serves only these through the ava-vad: scheme (vadassets.ts).
 */
const VAD_FILES = [
  "node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js",
  "node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx",
  "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
  "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
];
const copyVadFiles = (): Plugin => {
  let outDir = "";
  return {
    name: "ava-copy-vad-files",
    apply: "build",
    configResolved: (c) => void (outDir = c.build.outDir),
    closeBundle: () => {
      const dir = resolve(outDir, "vad");
      mkdirSync(dir, { recursive: true });
      for (const f of VAD_FILES) copyFileSync(resolve(f), resolve(dir, f.split("/").pop()!));
    },
  };
};
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve("src/shared") } },
    build: {
      rollupOptions: {
        // index: Ava's windows. wake: the hidden "Hi Ava" listener, which gets a much smaller bridge.
        input: { index: resolve("src/preload/index.ts"), wake: resolve("src/preload/wake.ts") },
      },
    },
  },
  renderer: {
    root: "src/renderer",
    resolve: { alias: { "@": resolve("src/renderer/src"), "@shared": resolve("src/shared") } },
    plugins: [react(), tailwindcss(), copyVadFiles()],
    build: {
      rollupOptions: {
        input: { index: resolve("src/renderer/index.html"), wake: resolve("src/renderer/wake.html") },
      },
    },
  },
});
