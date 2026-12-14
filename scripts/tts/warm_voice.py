"""Round 3 of her voice: warmer, friendlier, more intimate (Matei, 6 Dec 2026).

OmniVoice can't be told "speak warmly", but every sentence she says copies the delivery
of her reference clip (the anchor). So each candidate gets an anchor spoken with warm,
soft, personal words, and is then heard saying the same replies as today's voice.

  warm-today   today's voice (b-warm-low), re-anchored on the warm words: same voice, new mood
  warm-1..3    new voice designs (invented; no real person is cloned), warm anchor
  soft-whisper a breathy design, for contrast
  now          today's voice and anchor, unchanged

Replies go two or three sentences per render (how she'd sound with longer pieces).
Writes tts/samples4/ with index.html to listen.

  tts\\.venv\\Scripts\\python.exe -I scripts\\tts\\warm_voice.py
"""

import html
import json
import os
import random
import sys
from pathlib import Path

ROOT = Path(os.environ.get("AVA_TTS_DIR", str(Path(__file__).resolve().parents[2] / "tts")))
os.environ.setdefault("HF_HOME", str(ROOT / "hf"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ["USE_HUB_KERNELS"] = "NO"

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402
from omnivoice import OmniVoice  # noqa: E402

HERE = Path(__file__).resolve().parent
OUT = ROOT / "samples4"
RATE = 24000
STEPS = 32

# Warm, personal words for the anchor: the model reads them softly, and every reply copies that.
WARM_ANCHOR = {
    "en": "Hey, you. I'm really glad you're here. Come on, sit with me for a minute and tell me how your day went. I've got all the time in the world for you.",
    "ro": "Hei, tu. Mă bucur tare mult că ești aici. Hai, stai puțin cu mine și spune-mi cum a fost ziua ta. Am tot timpul din lume pentru tine.",
}

REPLIES = {
    "en": ["Sure, I checked. Your dentist appointment is at ten, and nothing else is on until four.",
           "The proofs came in this morning, so it might be worth a look before the call. Want me to remind you at half past nine?"],
    "ro": ["Sigur, m-am uitat. Programarea la dentist e la zece, iar până la patru nu mai ai nimic.",
           "Corecturile au venit azi-dimineață, așa că merită să le vezi înainte de apel. Vrei să-ți amintesc la nouă și jumătate?"],
}

# (name, voice design, seed); None = start from today's voice.
CANDIDATES = [
    ("warm-today", None, 23),
    ("warm-1", "female, young adult, low pitch, american accent", 3101),
    ("warm-2", "female, young adult, low pitch, american accent", 3202),
    ("warm-3", "female, young adult, very low pitch, american accent", 3303),
    ("soft-whisper", "female, young adult, low pitch, whisper", 3404),
]


def seed(n: int) -> None:
    random.seed(n)
    np.random.seed(n)
    torch.manual_seed(n)
    torch.cuda.manual_seed_all(n)


def flat(a) -> np.ndarray:
    return np.asarray(a, dtype=np.float32).reshape(-1)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    OUT.mkdir(parents=True, exist_ok=True)
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)
    # b-warm-low, the voice the warm one was made from (it was voice/ava.wav until 6 Dec).
    today = model.create_voice_clone_prompt(ref_audio=str(HERE / "voice" / "ava-b-warm-low.wav"), ref_text=(HERE / "voice" / "ava-b-warm-low.txt").read_text(encoding="utf-8").strip())

    def replies(name: str, prompt, s: int) -> None:
        for lang, pieces in REPLIES.items():
            audio = []
            for i, piece in enumerate(pieces):
                seed(s + i)
                audio += [flat(model.generate(text=piece, language=lang, voice_clone_prompt=prompt, num_step=STEPS)[0]), np.zeros(int(0.08 * RATE), np.float32)]
            sf.write(OUT / name / f"{lang}.wav", np.concatenate(audio), RATE)

    meta = {}
    (OUT / "now").mkdir(exist_ok=True)
    replies("now", today, 23)
    meta["now"] = "today's voice and anchor"
    for name, design, s in CANDIDATES:
        d = OUT / name
        d.mkdir(exist_ok=True)
        seed(s)
        kw = {"voice_clone_prompt": today} if design is None else {"instruct": design}
        sf.write(d / "anchor.wav", flat(model.generate(text=WARM_ANCHOR["en"], language="en", num_step=STEPS, **kw)[0]), RATE)
        (d / "anchor.txt").write_text(WARM_ANCHOR["en"], encoding="utf-8")
        prompt = model.create_voice_clone_prompt(ref_audio=str(d / "anchor.wav"), ref_text=WARM_ANCHOR["en"])
        replies(name, prompt, s)
        meta[name] = design or "today's voice, warm anchor"
        print("done", name, flush=True)

    (OUT / "candidates.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    rows = "".join(
        f"<tr><td><b>{n}</b><br><small>{html.escape(m)}</small></td>"
        + "".join(f"<td><audio controls preload='none' src='{n}/{f}.wav'></audio></td>" for f in ("anchor", "en", "ro"))
        + "</tr>"
        for n, m in meta.items()
    )
    (OUT / "index.html").write_text(
        "<!doctype html><meta charset='utf-8'><title>Ava: warmer voice</title>"
        "<style>body{font:15px system-ui;margin:2em;background:#111;color:#eee}td{padding:.5em 1em;vertical-align:top}small{color:#999}</style>"
        "<h1>Her voice, warmer</h1><p>Which sounds most real and friendly? 'now' is today.</p>"
        f"<table><tr><th></th><th>Warm reference</th><th>English</th><th>Romanian</th></tr>{rows}</table>",
        encoding="utf-8",
    )
    print("wrote", OUT / "index.html")


if __name__ == "__main__":
    main()
