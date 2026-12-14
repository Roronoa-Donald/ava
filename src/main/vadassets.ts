import { protocol } from "electron";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Serves the four files Silero voice detection needs (copied to out/renderer/vad
 * at build) to Ava's window, as ava-vad://assets/<name>. Chromium can't fetch
 * file: URLs, and the runtime fetches its WebAssembly. Only these names are
 * served; anything else is "not found".
 */

export const VAD_SCHEME = "ava-vad";
const TYPES: Record<string, string> = {
  "vad.worklet.bundle.min.js": "text/javascript",
  "ort-wasm-simd-threaded.mjs": "text/javascript",
  "ort-wasm-simd-threaded.wasm": "application/wasm",
  "silero_vad_v5.onnx": "application/octet-stream",
};

export const serveVadAssets = () =>
  protocol.handle(VAD_SCHEME, async (req) => {
    const url = new URL(req.url);
    const name = url.pathname.replace(/^\//, "");
    const type = TYPES[name];
    if (url.host !== "assets" || !type) return new Response("Not found", { status: 404 });
    try {
      const body = await readFile(join(__dirname, "../renderer/vad", name));
      return new Response(body, { headers: { "content-type": type, "access-control-allow-origin": "*" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
