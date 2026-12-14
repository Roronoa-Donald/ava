/**
 * Records his voice from the microphone and turns it into the 16 kHz mono WAV
 * that whisper.cpp wants.
 */

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let meter: { ctx: AudioContext; analyser: AnalyserNode; data: Float32Array<ArrayBuffer> } | null = null;

export const isRecording = () => recorder?.state === "recording";

/** Mic loudness 0-1 while recording (for the listening ring). */
export const micLevel = () => {
  if (!meter) return 0;
  meter.analyser.getFloatTimeDomainData(meter.data);
  let sum = 0;
  for (const v of meter.data) sum += v * v;
  return Math.min(1, Math.sqrt(sum / meter.data.length) * 4);
};

export const startRecording = async () => {
  if (isRecording()) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  meter = { ctx, analyser, data: new Float32Array(analyser.fftSize) };
  chunks = [];
  recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
};

const release = () => {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  void meter?.ctx.close();
  meter = null;
};

const toWav = (samples: Float32Array, rate: number) => {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  out.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, "data");
  out.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  return out.buffer;
};

/** Stops recording; returns WAV bytes, or null if it was too short to be speech. */
export const stopRecording = async (): Promise<ArrayBuffer | null> => {
  const rec = recorder;
  recorder = null;
  if (!rec || rec.state !== "recording") {
    release();
    return null;
  }
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
  rec.stop();
  await stopped;
  release();
  const blob = new Blob(chunks, { type: "audio/webm" });
  chunks = [];
  if (blob.size < 2000) return null;
  const decoder = new AudioContext();
  const decoded = await decoder.decodeAudioData(await blob.arrayBuffer()).finally(() => void decoder.close());
  if (decoded.duration < 0.35) return null;
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);
  // Whisper "hears" words in silence ("Thank you."), so a hold with nothing said sends nothing.
  if (loudestFrame(samples, rate) < SILENCE_RMS) return null;
  return toWav(samples, rate);
};

/** Below this, no 30 ms stretch of the recording is loud enough to be speech. */
const SILENCE_RMS = 0.012;

const loudestFrame = (samples: Float32Array, rate: number) => {
  const size = Math.round(rate * 0.03);
  let loudest = 0;
  for (let start = 0; start + size <= samples.length; start += size) {
    let sum = 0;
    for (let i = start; i < start + size; i++) sum += samples[i] * samples[i];
    loudest = Math.max(loudest, Math.sqrt(sum / size));
  }
  return loudest;
};

export const cancelRecording = () => {
  if (recorder?.state === "recording") recorder.stop();
  recorder = null;
  chunks = [];
  release();
};
