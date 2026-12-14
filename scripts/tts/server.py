"""Ava's local voice: a small HTTP server around OmniVoice, listening on 127.0.0.1 only.

Her voice is voice/ava.wav (an invented voice, made with OmniVoice voice design; see
voice/ava.source.txt). Every sentence is cloned from it, in English or Romanian.

  GET  /health                          -> {"ok": true, ...} once the model is loaded
  POST /speak {"text": "...", "lang": "ro", "fine": true} -> audio/wav (24 kHz, 16-bit mono)
        "fine" uses more decoding steps: slower, more natural (for pieces made while she talks)

Ava's main process starts it with the Python in tts\\.venv and stops it on quit.
Nothing is downloaded at run time.

  --bench DIR   instead of serving, time a few sentences at 16 and 32 steps and save them to DIR.
"""

import argparse
import io
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=8179)
parser.add_argument("--tts-dir", default=os.environ.get("AVA_TTS_DIR", str(Path(__file__).resolve().parents[2] / "tts")))
parser.add_argument("--voice", default=str(HERE / "voice" / "ava.wav"))
parser.add_argument("--steps", type=int, default=16, help="decoding steps: 16 is faster, 32 is OmniVoice's default")
parser.add_argument("--fine-steps", type=int, default=32, help='steps for a request with "fine": true (pieces made while she is already talking)')
parser.add_argument("--bench", default="")
args = parser.parse_args()

os.environ.setdefault("HF_HOME", str(Path(args.tts_dir) / "hf"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ["USE_HUB_KERNELS"] = "NO"  # transformers would fetch code from Hugging Face otherwise

import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from omnivoice import OmniVoice  # noqa: E402

RATE = 24000
MAX_CHARS = 1200

started = time.time()
model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)
voice_path = Path(args.voice)
prompt = model.create_voice_clone_prompt(ref_audio=str(voice_path), ref_text=voice_path.with_suffix(".txt").read_text(encoding="utf-8").strip())
lock = threading.Lock()


def say(text: str, lang: str | None, steps: int | None = None):
    with lock:
        return model.generate(text=text, language=lang, voice_clone_prompt=prompt, num_step=steps or args.steps)[0]


def wav_bytes(audio) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, audio, RATE, format="WAV", subtype="PCM_16")
    return buf.getvalue()


say("Hello.", "en")  # the first generation is slow (CUDA warm-up): do it before saying "ready"
print(f"loaded in {time.time() - started:.1f} s", flush=True)

if args.bench:
    out = Path(args.bench)
    out.mkdir(parents=True, exist_ok=True)
    lines = [
        ("en", "Sure, give me a second."),
        ("en", "Your next meeting is at three, with the team, and you're free after four."),
        ("ro", "Sigur, îți spun imediat."),
        ("ro", "Mâine la zece ai programare la dentist, iar după-amiaza e liberă."),
    ]
    for steps in (16, 32):
        for i, (lang, text) in enumerate(lines):
            torch.cuda.synchronize()
            t = time.time()
            audio = say(text, lang, steps)
            torch.cuda.synchronize()
            took = time.time() - t
            sf.write(out / f"s{steps}-{i}-{lang}.wav", audio, RATE)
            print(f"steps {steps} {lang}: {len(audio) / RATE:.1f} s of speech in {took:.2f} s  | {text}", flush=True)
    print(f"peak graphics memory: {torch.cuda.max_memory_allocated() / 2**30:.2f} GiB", flush=True)
    sys.exit(0)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):  # quiet: Ava's main process doesn't read the log
        pass

    def reply(self, code: int, body: bytes, kind: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def error(self, code: int, message: str) -> None:
        self.reply(code, json.dumps({"error": message}).encode(), "application/json")

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, json.dumps({"ok": True, "steps": args.steps, "fine_steps": args.fine_steps}).encode(), "application/json")
        self.error(404, "not found")

    def do_POST(self):
        if self.path != "/speak":
            return self.error(404, "not found")
        size = int(self.headers.get("Content-Length") or 0)
        if size <= 0 or size > 20_000:
            return self.error(413, "request too large")
        try:
            body = json.loads(self.rfile.read(size))
            text = str(body.get("text", "")).strip()[:MAX_CHARS]
            lang = body.get("lang") if body.get("lang") in ("en", "ro") else None
            fine = body.get("fine") is True
        except (ValueError, AttributeError):
            return self.error(400, "bad JSON")
        if not text:
            return self.error(400, "no text")
        try:
            audio = say(text, lang, args.fine_steps if fine else None)
        except Exception as err:  # report, keep serving
            return self.error(500, f"{type(err).__name__}: {err}")
        self.reply(200, wav_bytes(audio), "audio/wav")


server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
print(f"ready on 127.0.0.1:{args.port}", flush=True)
server.serve_forever()
