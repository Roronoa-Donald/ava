import { BrowserWindow, desktopCapturer, nativeImage, screen } from "electron";
import { closeSync, openSync, readSync } from "node:fs";
import { offLimitsIn } from "./profile";

/**
 * One picture of the user's screen, only when they ask her to look ("what's this
 * error?"). The monitor their mouse is on, without Ava's own windows (hidden for
 * a moment), scaled down to what Claude reads best. Nothing is captured in the
 * background, and nothing is captured while a window of an off-limits area
 * (data/profile.json) is open.
 */

/** Claude reads images up to about this many pixels on the long side; larger is only slower. */
const MAX_EDGE = 1568;
const JPEG_QUALITY = 75;

export interface ScreenShot {
  base64: string;
  width: number;
  height: number;
  display: string;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Titles of the open windows that mention their employer's work, if any. */
export const offLimitsWindows = async () => {
  const windows = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 } });
  return windows.map((w) => w.name).filter((name) => !!offLimitsIn(name));
};

/** Picture files she can look at (a photo, a screenshot, a rendered preview). */
export const IMAGE_FILE = /\.(png|jpe?g|webp|bmp|gif)$/i;

/** The EXIF orientation (1-8) a camera wrote into a JPEG, 1 when there is none. Phones save photos sideways and set this. */
const jpegOrientation = (path: string) => {
  const head = Buffer.alloc(128 * 1024);
  const fd = openSync(path, "r");
  const n = (() => {
    try {
      return readSync(fd, head, 0, head.length, 0);
    } finally {
      closeSync(fd);
    }
  })();
  const b = head.subarray(0, n);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1];
    const size = b.readUInt16BE(at + 2);
    if (marker === 0xda) break; // image data starts: no EXIF before it
    if (marker === 0xe1 && b.toString("latin1", at + 4, at + 10) === "Exif\0\0") {
      const tiff = at + 10;
      if (tiff + 8 > b.length) return 1;
      const le = b.toString("latin1", tiff, tiff + 2) === "II";
      const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > b.length) return 1;
      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > b.length) return 1;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    at += 2 + size;
  }
  return 1;
};

/** Turns the pixels the way the EXIF orientation says, so the picture is upright (Electron ignores the tag). */
const upright = (image: Electron.NativeImage, orientation: number) => {
  if (orientation === 1) return image;
  const { width: w, height: h } = image.getSize();
  const src = new Uint32Array(new Uint8Array(image.toBitmap()).buffer);
  const swap = orientation >= 5;
  const W = swap ? h : w;
  const H = swap ? w : h;
  const out = new Uint32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [sx, sy] =
        orientation === 2 ? [w - 1 - x, y]
        : orientation === 3 ? [w - 1 - x, h - 1 - y]
        : orientation === 4 ? [x, h - 1 - y]
        : orientation === 5 ? [y, x]
        : orientation === 6 ? [y, h - 1 - x]
        : orientation === 7 ? [w - 1 - y, h - 1 - x]
        : [w - 1 - y, x];
      out[y * W + x] = src[sy * w + sx];
    }
  }
  return nativeImage.createFromBitmap(Buffer.from(out.buffer), { width: W, height: H });
};

/** An image file, scaled down like the screen pictures and turned upright. Null if it isn't a readable picture. */
export const loadImage = (path: string) => {
  const image = nativeImage.createFromPath(path);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const small = scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "best" }) : image;
  const turned = /\.jpe?g$/i.test(path) ? upright(small, jpegOrientation(path)) : small;
  const got = turned.getSize();
  const original = got.width > got.height === width > height ? { width, height } : { width: height, height: width };
  return { base64: turned.toJPEG(85).toString("base64"), width: got.width, height: got.height, original };
};

export const captureScreen = async (): Promise<ScreenShot> => {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { width, height } = display.size;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const size = { width: Math.round(width * scale), height: Math.round(height * scale) };

  // Her own windows step aside for the picture, then come back without taking focus.
  const ours = BrowserWindow.getAllWindows()
    .filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized())
    .map((w) => ({ w, opacity: w.getOpacity() }));
  for (const { w } of ours) w.setOpacity(0);
  try {
    await wait(120);
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const source = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) throw new Error("Windows gave me an empty picture of the screen.");
    const image = source.thumbnail;
    const got = image.getSize();
    return {
      base64: image.toJPEG(JPEG_QUALITY).toString("base64"),
      width: got.width,
      height: got.height,
      display: sources.length > 1 ? `the screen their mouse is on (${display.label || `display ${display.id}`})` : "their screen",
    };
  } finally {
    for (const { w, opacity } of ours) if (!w.isDestroyed()) w.setOpacity(opacity);
  }
};
