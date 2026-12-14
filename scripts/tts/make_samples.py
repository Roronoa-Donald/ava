"""Candidate voices for Ava, made with OmniVoice voice design (no real person is cloned).

For each candidate (a description plus a seed) it writes, under tts/samples/<name>/:
  en.wav        English, designed from the description. This clip is the candidate's voice.
  ro-clone.wav  Romanian, cloned from en.wav (same voice; may carry an English accent).
  ro-design.wav Romanian, designed from the same description and seed (may be a slightly different voice).
and tts/samples/index.html to listen to them side by side. Timings and graphics memory go in timings.txt.

Run with the tts venv, e.g.:
  tts\\.venv\\Scripts\\python.exe scripts\\tts\\make_samples.py
"""

import html
import os
import random
import sys
import time
from pathlib import Path

ROOT = Path(os.environ.get("AVA_TTS_DIR", str(Path(__file__).resolve().parents[2] / "tts")))
os.environ.setdefault("HF_HOME", str(ROOT / "hf"))
# Nothing downloads at run time: the model is fetched once by setup-local-voice.ps1, and
# transformers must not fetch "hub kernels" (code from Hugging Face; they need Triton, absent on Windows).
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ["USE_HUB_KERNELS"] = "NO"

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from omnivoice import OmniVoice  # noqa: E402

RATE = 24000
OUT = ROOT / "samples"

EN = "Hi Matei. Your day looks calm: the dentist is at ten, and the rest of the afternoon is yours. Want me to keep it that way?"
RO = [
    "Bună, Matei. Ziua de azi arată liniștită: la zece ai programare la dentist, iar după-amiaza e a ta.",
    "Am pus pe listă să suni la dentist vineri. Dacă vrei, îți reamintesc joi seara, ca să nu uiți.",
]

# Ava, per PERSONA.md: a calm, warm woman, late twenties to thirties. Accent only affects English.
# Tried and dropped: "british accent" and "middle-aged" gave non-speech (music-like noise) in
# English on two seeds each (checked by transcribing with whisper), so their clones failed too.
CANDIDATES = [
    ("a-warm-low", "female, young adult, low pitch, american accent", 11),
    ("b-warm-low", "female, young adult, low pitch, american accent", 23),
    ("c-moderate", "female, young adult, moderate pitch, american accent", 7),
    ("d-moderate", "female, young adult, moderate pitch, american accent", 42),
]


def seed(n: int) -> None:
    random.seed(n)
    np.random.seed(n)
    torch.manual_seed(n)
    torch.cuda.manual_seed_all(n)


def without_accent(instruct: str) -> str:
    return ", ".join(p for p in instruct.split(", ") if "accent" not in p)


def main() -> None:
    only = set(sys.argv[1:])
    OUT.mkdir(parents=True, exist_ok=True)
    log = []

    t = time.time()
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)
    log.append(f"model load: {time.time() - t:.1f} s")

    def gen(path: Path, **kw) -> None:
        torch.cuda.synchronize()
        t0 = time.time()
        audio = model.generate(**kw)[0]
        torch.cuda.synchronize()
        took = time.time() - t0
        sf.write(path, audio, RATE)
        secs = len(audio) / RATE
        line = f"{path.parent.name}/{path.name}: {secs:.1f} s of speech in {took:.2f} s (RTF {took / secs:.2f})"
        print(line, flush=True)
        log.append(line)

    for name, instruct, s in CANDIDATES:
        if only and name not in only:
            continue
        d = OUT / name
        d.mkdir(exist_ok=True)
        seed(s)
        gen(d / "en.wav", text=EN, instruct=instruct)
        seed(s)
        gen(d / "ro-design.wav", text=" ".join(RO), instruct=without_accent(instruct))
        # The designed English clip becomes the voice: cloning is OmniVoice's most stable mode.
        seed(s)
        gen(d / "ro-clone.wav", text=" ".join(RO), ref_audio=str(d / "en.wav"), ref_text=EN)

    # One short sentence, as Ava would ask for it: how long until the first audio.
    first = next((OUT / n / "en.wav" for n, _, _ in CANDIDATES if (OUT / n / "en.wav").exists()), None)
    if first:
        for _ in range(2):
            gen(OUT / "first-sentence.wav", text="Sure, give me a second.", ref_audio=str(first), ref_text=EN)

    log.append(f"peak graphics memory (PyTorch): {torch.cuda.max_memory_allocated() / 2**30:.2f} GiB")
    (OUT / "timings.txt").write_text("\n".join(log) + "\n", encoding="utf-8")
    print(log[-1])

    rows = []
    for name, instruct, s in CANDIDATES:
        d = OUT / name
        if not (d / "en.wav").exists():
            continue
        cells = "".join(
            f"<td>{label}<br><audio controls preload='none' src='{name}/{f}'></audio></td>"
            for label, f in [("English", "en.wav"), ("Romanian, same voice (cloned)", "ro-clone.wav"), ("Romanian, designed", "ro-design.wav")]
        )
        rows.append(f"<tr><th>{name}<br><small>{html.escape(instruct)}, seed {s}</small></th>{cells}</tr>")
    page = (
        "<!doctype html><meta charset='utf-8'><title>Ava voice candidates</title>"
        "<style>body{font:15px system-ui;background:#111;color:#eee;padding:24px}td,th{padding:10px;text-align:left;vertical-align:top}"
        "small{color:#999}audio{width:260px}</style>"
        "<h1>Ava voice candidates</h1><p>Each row is one invented voice. Pick the one that sounds like her; "
        "the middle column is that same voice speaking Romanian.</p>"
        f"<table>{''.join(rows)}</table>"
    )
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print("wrote", OUT / "index.html")


if __name__ == "__main__":
    main()
