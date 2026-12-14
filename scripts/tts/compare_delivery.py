"""Renders the same replies in her voice four ways, to hear what makes her sound fake.

  1-now        one sentence per render, 16 steps (how she speaks since 3 Dec)
  2-steps32    one sentence per render, 32 steps (OmniVoice's default quality)
  3-joined     two or three sentences per render (up to ~220 characters), 16 steps
  4-joined32   two or three sentences per render, 32 steps

Same voice (scripts/tts/voice/ava.wav), same seed. Pieces are joined with the short gap
she has between pieces when she speaks. Writes tts/samples3/ with index.html to listen,
and how long each render took (more steps = slower first sound).

  tts\\.venv\\Scripts\\python.exe -I scripts\\tts\\compare_delivery.py
"""

import html
import json
import os
import random
import re
import sys
import time
from pathlib import Path

ROOT = Path(os.environ.get("AVA_TTS_DIR", str(Path(__file__).resolve().parents[2] / "tts")))
os.environ.setdefault("HF_HOME", str(ROOT / "hf"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ["USE_HUB_KERNELS"] = "NO"

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from omnivoice import OmniVoice  # noqa: E402

RATE = 24000
GAP = 0.08  # seconds between pieces, about what she has when one clip follows another
OUT = ROOT / "samples3"
VOICE = Path(__file__).resolve().parent / "voice" / "ava.wav"

REPLIES = {
    "en": "Sure, I checked. Your dentist appointment is at ten, and nothing else is on until four. "
    "The proofs came in this morning, so it might be worth a look before the call. "
    "Want me to remind you at half past nine?",
    "ro": "Sigur, m-am uitat. Programarea la dentist e la zece, iar până la patru nu mai ai nimic. "
    "Corecturile au venit azi-dimineață, așa că merită să le vezi înainte de apel. "
    "Vrei să-ți amintesc la nouă și jumătate?",
}

VARIANTS = [("1-now", False, 16), ("2-steps32", False, 32), ("3-joined", True, 16), ("4-joined32", True, 32)]


def sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?…])\s+", text.strip()) if s]


def joined(parts: list[str]) -> list[str]:
    """Her first sentence alone (fast first sound), then up to ~220 characters per piece."""
    out = [parts[0]]
    for s in parts[1:]:
        if len(out) > 1 and len(out[-1]) + len(s) < 220:
            out[-1] += " " + s
        else:
            out.append(s)
    return out


def seed(n: int) -> None:
    random.seed(n)
    np.random.seed(n)
    torch.manual_seed(n)
    torch.cuda.manual_seed_all(n)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)
    prompt = model.create_voice_clone_prompt(ref_audio=str(VOICE), ref_text=VOICE.with_suffix(".txt").read_text(encoding="utf-8").strip())
    model.generate(text="Hello.", language="en", voice_clone_prompt=prompt, num_step=16)  # warm up
    results = []
    for lang, reply in REPLIES.items():
        for name, join, steps in VARIANTS:
            pieces = joined(sentences(reply)) if join else sentences(reply)
            audio, times = [], []
            for i, piece in enumerate(pieces):
                seed(23 + i)
                t = time.perf_counter()
                a = model.generate(text=piece, language=lang, voice_clone_prompt=prompt, num_step=steps)[0]
                times.append(time.perf_counter() - t)
                audio += [np.asarray(a, dtype=np.float32).reshape(-1), np.zeros(int(GAP * RATE), dtype=np.float32)]
            path = OUT / f"{lang}-{name}.wav"
            sf.write(path, np.concatenate(audio), RATE)
            results.append({"file": path.name, "lang": lang, "variant": name, "pieces": len(pieces), "first_s": round(times[0], 2), "total_s": round(sum(times), 2)})
            print(f"{path.name}: {len(pieces)} pieces, first {times[0]:.2f} s, all {sum(times):.2f} s", flush=True)
    (OUT / "results.json").write_text(json.dumps(results, indent=1), encoding="utf-8")
    rows = "".join(
        f"<tr><td>{r['lang']}</td><td>{html.escape(r['variant'])}</td><td>{r['pieces']}</td><td>{r['first_s']} s</td>"
        f"<td><audio controls preload='none' src='{r['file']}'></audio></td></tr>"
        for r in results
    )
    (OUT / "index.html").write_text(
        "<!doctype html><meta charset='utf-8'><title>Ava: delivery</title>"
        "<style>body{font:15px system-ui;margin:2em;background:#111;color:#eee}td{padding:.4em 1em}</style>"
        "<h1>Same voice, four ways</h1><p>1-now is how she sounds today. Which sounds least fake?</p>"
        f"<table><tr><th>Lang</th><th>Way</th><th>Pieces</th><th>First piece took</th><th></th></tr>{rows}</table>",
        encoding="utf-8",
    )
    print("wrote", OUT / "index.html")


if __name__ == "__main__":
    main()
