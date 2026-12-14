/**
 * Plays Ava's voice. The main process makes it (her own voice on this PC, or
 * ElevenLabs) as WAV or MP3, a piece at a time; an analyser measures its loudness
 * so her mouth follows the words. When no audio comes back she uses the most
 * natural Windows voice (then the mouth uses a generic talking rhythm).
 */

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let source: AudioBufferSourceNode | null = null;
let samples: Float32Array<ArrayBuffer> | null = null;
let token = 0;

const audio = () => {
  if (!ctx) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.connect(ctx.destination);
    samples = new Float32Array(analyser.fftSize);
  }
  return { ctx, analyser: analyser! };
};

/** Loudness of what she's saying right now, 0-1; -1 when it can't be measured. */
export const voiceLevel = () => {
  if (!source || !analyser || !samples) return -1;
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const v of samples) sum += v * v;
  return Math.sqrt(sum / samples.length);
};

const PREFERRED = [/Microsoft (Ava|Emma|Jenny|Aria|Sonia|Libby).*(Online|Natural)/i, /Microsoft (Ava|Emma|Jenny|Aria|Sonia|Libby)/i, /Microsoft (Zira|Hazel|Susan)/i, /female/i];

const windowsVoice = (text: string, done: () => void) => {
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const romanian = /[ăâîșşțţ]/i.test(text);
  const voices = synth.getVoices();
  const pool = voices.filter((v) => v.lang.toLowerCase().startsWith(romanian ? "ro" : "en"));
  const voice = PREFERRED.map((p) => pool.find((v) => p.test(v.name))).find(Boolean) ?? pool[0];
  if (voice) {
    u.voice = voice;
    u.lang = voice.lang;
  }
  u.rate = 1;
  u.onend = done;
  u.onerror = done;
  synth.speak(u);
};

/** The piece she's saying right now, to tell her own echo from his words (bargein.ts). */
let nowSaying = "";
export const sayingNow = () => nowSaying;

export const stopSpeaking = () => {
  token++;
  nowSaying = "";
  try {
    source?.stop();
  } catch {
    /* already stopped */
  }
  source = null;
  window.speechSynthesis.cancel();
};

const romanian = (text: string) =>
  /[ăâîșşțţ]/i.test(text) || /(^|[^\p{L}])(și|sau|este|sunt|pentru|care|vrei|bine|acum|nu|cu)(?=$|[^\p{L}])/iu.test(text);

/**
 * Her reply in pieces, so she starts talking after the first sentence instead of
 * after the whole reply. The first piece is one sentence (fast to make); later
 * ones gather a few sentences, up to about 220 characters.
 */
const pieces = (text: string) => {
  // A sentence ends at . ! ? … followed by a space, so "10.30" and "3.5" stay whole.
  const sentences = text.split(/(?<=[.!?…]["'”’)\]]*)\s+/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const s of sentences) {
    const last = out.length > 1 || (out.length === 1 && out[0].length < 25) ? out.length - 1 : -1;
    if (last >= 0 && out[last].length + s.length < 220) out[last] += ` ${s}`;
    else out.push(s);
  }
  return out;
};

/** Plays one decoded piece; resolves when it has finished (or was stopped). */
const play = (buffer: AudioBuffer, onFirstSound: () => void) =>
  new Promise<void>((resolve) => {
    const { ctx, analyser } = audio();
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(analyser);
    node.onended = () => {
      if (source === node) source = null;
      resolve();
    };
    source = node;
    node.start();
    onFirstSound();
  });

/** Speak a line. onStart/onEnd bracket the time she's audibly talking. */
export const speak = async (text: string, events: { onStart?: () => void; onEnd?: () => void } = {}) => {
  stopSpeaking();
  const mine = ++token;
  const line = text.trim();
  if (!line) return events.onEnd?.();
  const lang = romanian(line) ? "ro" : "en";
  const parts = pieces(line);
  const fetchPart = (i: number) => (i < parts.length ? window.ava.voice.speak(parts[i], lang).catch(() => null) : Promise.resolve(null));

  let started = false;
  const start = () => {
    if (!started) {
      started = true;
      events.onStart?.();
    }
  };
  // Each piece is fetched while the one before it plays.
  let next = fetchPart(0);
  for (let i = 0; i < parts.length; i++) {
    const clip = await next;
    if (mine !== token) return;
    next = fetchPart(i + 1);
    let buffer: AudioBuffer | null = null;
    if (clip) {
      try {
        const { ctx } = audio();
        if (ctx.state === "suspended") await ctx.resume();
        buffer = await ctx.decodeAudioData(clip);
      } catch {
        buffer = null;
      }
    }
    if (mine !== token) return;
    nowSaying = parts[i];
    if (!buffer) {
      // No audio for this piece: the Windows voice says the rest.
      nowSaying = parts.slice(i).join(" ");
      start();
      return windowsVoice(parts.slice(i).join(" "), () => {
        if (mine === token) events.onEnd?.();
      });
    }
    await play(buffer, start);
    if (mine !== token) return;
  }
  events.onEnd?.();
};

export interface SpeechEvents {
  /** First sound of the reply. */
  onStart?: () => void;
  /** She has said everything that has arrived so far and is waiting for more (a tool is running). */
  onPause?: () => void;
  /** Talking again after a pause. */
  onResume?: () => void;
  /** All of it has been said (or she was stopped). */
  onEnd?: () => void;
}

/**
 * How long she waits for a piece of her own voice once it's needed. Usually it
 * takes about 1 s; past this the Windows voice says it (and the rest of the reply).
 */
const VOICE_WAIT_MS = 6000;

/**
 * How many characters of finer audio her voice makes per second (32 decoding
 * steps on his RTX 3060: about 50, measured 6 Dec; the fast setting does about
 * 100). A piece made while another plays may be finer and longer, as long as it
 * should be ready before the one playing ends.
 */
const FINE_CHARS_PER_SECOND = 45;
const MAX_PIECE_CHARS = 220;

/** Text that has arrived: whole sentences, and the unfinished rest. */
const SENTENCE_END = /[.!?…]["'”’)\]]*\s+/g;
const splitDone = (buffer: string) => {
  let cut = 0;
  for (const m of buffer.matchAll(SENTENCE_END)) cut = m.index + m[0].length;
  return { done: buffer.slice(0, cut), rest: buffer.slice(cut) };
};

/**
 * Speaks a reply while it is still being written: each sentence goes to her
 * voice as soon as it is complete, so she starts talking after the first one
 * instead of after the whole turn (thinking and tool steps included).
 *
 *   const s = speakStream(events); s.push(delta) ...; s.flush() at a tool step; s.end() when the turn is over.
 *
 * A reply that opens with "(" may be one wholly in brackets ("not for me"): it
 * is held back until the end, and stays silent if it was.
 */
export const speakStream = (events: SpeechEvents = {}) => {
  stopSpeaking();
  const mine = ++token;
  let buffer = "";
  let all = "";
  let ended = false;
  let started = false;
  let paused = false;
  let finished = false;
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  const poke = () => {
    wake?.();
    wake = null;
  };

  /** Asks for the next piece now, if one is due and none is being made (set up in run). */
  let topUp = () => {};
  const enqueue = (text: string) => {
    for (const p of pieces(text)) queue.push(p);
    topUp();
    poke();
  };
  const take = (final: boolean) => {
    if (all.trimStart().startsWith("(") && !final) return; // maybe "(not for me)": wait for the end
    const { done, rest } = final ? { done: buffer, rest: "" } : splitDone(buffer);
    buffer = rest;
    if (done.trim()) enqueue(done.trim());
  };

  const lang = () => (romanian(all) ? "ro" : "en");
  /** Her voice stalled once this reply: the Windows voice says the rest, without asking again. */
  let stalled = false;
  const fetchPiece = (text: string, fine: boolean): Promise<ArrayBuffer | null> =>
    stalled ? Promise.resolve(null) : window.ava.voice.speak(text, lang(), fine).catch(() => null);
  /** The piece's audio, or null if it isn't ready within VOICE_WAIT_MS of being needed. */
  const ready = async (clip: Promise<ArrayBuffer | null>) => {
    let timer = 0;
    const late = new Promise<"late">((r) => (timer = window.setTimeout(() => r("late"), VOICE_WAIT_MS)));
    const got = await Promise.race([clip, late]);
    window.clearTimeout(timer);
    if (got !== "late") return got;
    stalled = true;
    return null;
  };

  const run = async () => {
    type Piece = { text: string; clip: Promise<ArrayBuffer | null> };
    /**
     * The next piece. `playing`: seconds of audio playing while it is made, or
     * null when it's needed now (the first piece, or after a pause): then it is one
     * sentence, made the fast way. Otherwise it gathers the sentences that have
     * arrived and is made finer, as much as fits in the time.
     */
    const next = (playing: number | null): Piece | null => {
      let text = queue.shift();
      if (text === undefined) return null;
      if (playing === null) return { text, clip: fetchPiece(text, false) };
      const room = Math.max(text.length, Math.min(MAX_PIECE_CHARS, playing * FINE_CHARS_PER_SECOND));
      while (queue.length && text.length + 1 + queue[0].length <= room) text += ` ${queue.shift()}`;
      return { text, clip: fetchPiece(text, text.length <= playing * FINE_CHARS_PER_SECOND) };
    };
    let prefetched: Piece | null = null;
    /** When the piece playing now ends (performance.now() ms), or 0. */
    let playingUntil = 0;
    // A sentence that arrives while she talks is asked for at once, sized to the time left.
    topUp = () => {
      if (!playingUntil || prefetched || !queue.length || mine !== token) return;
      prefetched = next(Math.max(0, (playingUntil - performance.now()) / 1000));
    };
    for (;;) {
      if (mine !== token) return;
      const current = prefetched ?? next(null);
      prefetched = null;
      if (!current) {
        if (ended) break;
        if (started && !paused) {
          paused = true;
          events.onPause?.();
        }
        await new Promise<void>((r) => (wake = r));
        continue;
      }
      const clip = await ready(current.clip);
      if (mine !== token) return;
      let buffer: AudioBuffer | null = null;
      if (clip) {
        try {
          const { ctx } = audio();
          if (ctx.state === "suspended") await ctx.resume();
          buffer = await ctx.decodeAudioData(clip);
        } catch {
          buffer = null;
        }
      }
      if (mine !== token) return;
      // Fetch the next piece while this one plays (its length sets how fine the next can be).
      playingUntil = buffer ? performance.now() + buffer.duration * 1000 : 0;
      prefetched = next(buffer ? buffer.duration : null);
      const begin = () => {
        if (!started) {
          started = true;
          events.onStart?.();
        } else if (paused) {
          paused = false;
          events.onResume?.();
        }
      };
      nowSaying = current.text;
      if (buffer) await play(buffer, begin);
      else {
        // No audio for this piece: the Windows voice says it.
        begin();
        await new Promise<void>((r) => windowsVoice(current.text, r));
      }
      playingUntil = 0;
    }
    finished = true;
    if (mine === token) events.onEnd?.();
  };
  void run();

  return {
    push(delta: string) {
      if (mine !== token || ended) return;
      buffer += delta;
      all += delta;
      take(false);
    },
    /** A tool step is starting: say what has arrived, even without a full stop. */
    flush() {
      if (mine !== token || ended) return;
      if (!all.trimStart().startsWith("(")) take(true);
      else buffer += "\n";
    },
    end() {
      if (mine !== token || ended) return;
      if (/^\(.*\)$/s.test(all.trim())) buffer = ""; // wholly in brackets: not for her to say
      take(true);
      ended = true;
      poke();
    },
    /** Something has been or will be said. */
    get spoke() {
      return started;
    },
    /** Still speaking or about to: not finished, and not cut off by other speech. */
    get active() {
      return mine === token && !finished;
    },
  };
};

/** A short, soft two-note chime: "I'm listening". Resolves when it has finished. */
export const chime = async () => {
  const { ctx } = audio();
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});
  const t = ctx.currentTime + 0.02;
  for (const [i, freq] of [880, 1320].entries()) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    const at = t + i * 0.11;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(0.12, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.18);
  }
  await new Promise((r) => setTimeout(r, 330));
};
