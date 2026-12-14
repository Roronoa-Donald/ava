import { type Interruption, judge } from "./heard";
import { sayingNow } from "./speech";
import { floatsToWav, startVad, stopVad, type VadHandlers } from "./vad";

/**
 * Talking over her. While she speaks, voice detection listens; each stretch of
 * speech goes to Whisper, and heard.ts decides whether it was meant for her.
 */

export type { Interruption };

/**
 * Looser than the library's strictest settings on purpose: a soft, short "stop"
 * after "Ava," must keep the stretch going (only frames above the first threshold
 * reset its 1 s end timer), or the two halves arrive separately (8 Dec tests).
 * The words decide what counts, not the detector.
 */
const WHILE_SPEAKING = { positiveSpeechThreshold: 0.4, negativeSpeechThreshold: 0.3, minSpeechMs: 250, redemptionMs: 1000, preSpeechPadMs: 300 };

/**
 * With a video or the TV talking in the room, the speech never pauses, so the
 * stretch never ends and "Ava, stop" would be buried in it (8 Dec test: one
 * 13-second stretch). So once a stretch has gone on for 3 s, the last 3 s are
 * checked every 1.5 s.
 */
const FRAME_MS = 32;
const WINDOW_FRAMES = Math.round(3000 / FRAME_MS);
const LONG_AFTER_MS = 3000;
const CHECK_EVERY_MS = 1500;

let watching = false;
let mine: VadHandlers | null = null;
/**
 * Stretches of other talk (TV, a video, people in the room) heard while she spoke
 * last. The TV doesn't pause for her answer, so with it on her follow-up window
 * took the next TV line as his reply, again and again (13 Dec). App skips the
 * follow-up window when this is above zero.
 */
let otherTalk = 0;
export const otherTalkWhileSpeaking = () => otherTalk;
/** Run as she stops: judges talk still going on at that moment (set by watchForInterruption). */
let lastLook: (() => void) | null = null;
/** Talk still going on when she stops, at least this long, is judged once more. */
const STILL_TALKING_MS = 1200;

const join = (frames: Float32Array[]) => {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
};

export const watchForInterruption = async (onInterrupt: (i: Interruption) => void, log: (line: string) => void = () => {}) => {
  if (watching) return;
  watching = true;
  otherTalk = 0;
  let deciding = false;
  let recent: Float32Array[] = [];
  let speechSince = 0;
  let lastCheck = 0;
  /** What she was saying most recently; sayingNow() is empty once she has stopped. */
  let lastSaying = "";

  /** Whole: a finished stretch. Otherwise the last 3 s of one still going on. */
  const decide = async (audio: Float32Array, whole: boolean) => {
    if (deciding) return whole && log("heard more speech while still deciding the last one: skipped");
    deciding = true;
    try {
      const text = (await window.ava.stt.transcribe(floatsToWav(audio))).trim();
      // Only while she still speaks: afterwards what she was saying is gone, so her own
      // voice's tail would look like other talk.
      if (!watching) return whole && log(`heard "${text}" after she had finished: ignored`);
      const { act, why } = judge(text, sayingNow() || lastSaying, whole);
      // Two words or more, so a cough or a lone "wow" doesn't count.
      if (!act && why === "not for her, carrying on" && text.split(/\s+/).filter(Boolean).length >= 2) otherTalk++;
      if (act || whole) log(`heard "${text}" (${(audio.length / 16000).toFixed(1)} s${whole ? "" : ", long stretch"}): ${why}`);
      if (act) onInterrupt(act);
    } catch {
      /* couldn't hear it: carry on */
    } finally {
      deciding = false;
    }
  };

  const handlers: VadHandlers = {
    onStart: () => {
      speechSince = lastCheck = Date.now();
    },
    onMisfire: () => {
      speechSince = 0;
    },
    onFrame: (frame) => {
      lastSaying = sayingNow() || lastSaying;
      recent.push(frame);
      if (recent.length > WINDOW_FRAMES) recent = recent.slice(-WINDOW_FRAMES);
      const now = Date.now();
      if (!watching || !speechSince || deciding || now - speechSince < LONG_AFTER_MS || now - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = now;
      void decide(join(recent), false);
    },
    onEnd: (audio) => {
      speechSince = 0;
      if (watching) void decide(audio, true);
    },
  };
  // Her short replies end before a TV line does, so the checks above never ran
  // (13 Dec: "Still the TV, it seems." and the next TV line went out as his).
  // Talk that is still going on as she stops is checked once more: only for
  // counting other talk, never to interrupt (she has already finished).
  lastLook = () => {
    if (!speechSince || Date.now() - speechSince < STILL_TALKING_MS || !recent.length) return;
    const audio = join(recent);
    const saying = lastSaying;
    void window.ava.stt
      .transcribe(floatsToWav(audio))
      .then((heard) => {
        const text = heard.trim();
        const { act, why } = judge(text, saying, false);
        const counted = !act && why === "not for her, carrying on" && text.split(/\s+/).filter(Boolean).length >= 2;
        if (counted) otherTalk++;
        log(`still talking as she stopped: "${text}": ${counted ? "other talk" : why}`);
      })
      .catch(() => {
        /* couldn't hear it */
      });
  };
  mine = handlers;
  const ok = await startVad(WHILE_SPEAKING, handlers);
  if (!ok) watching = false;
};

export const stopWatching = async () => {
  if (!watching) return;
  watching = false;
  lastLook?.();
  lastLook = null;
  const owner = mine;
  mine = null;
  if (owner) await stopVad(owner);
};
