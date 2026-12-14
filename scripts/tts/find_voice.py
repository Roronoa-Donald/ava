"""Round 2 of finding Ava's voice: more invented voices, rendered the way she really speaks.

Every candidate is a voice design (description + seed; no real person is cloned). Its
"anchor" clip is designed in one language, and then, exactly as the voice server does,
every test line is cloned from that anchor. Round 1 anchored every voice in English,
which can leave an English accent in her Romanian; here most anchors are Romanian.

Writes tts/samples2/<name>/{anchor,en,ro,ro-long}.wav, plus index.html to listen and
results.tsv for the Whisper check (check_voices.py).

  tts\\.venv\\Scripts\\python.exe -I scripts\\tts\\find_voice.py
"""

import json
import os
import random
import shutil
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
OUT = ROOT / "samples2"
HERE = Path(__file__).resolve().parent

# What the anchor clip says. It becomes the voice's reference, so it is calm and warm, like her.
ANCHOR = {
    "ro": "Bună, Matei. Ziua de azi arată liniștită: la zece ai programare la dentist, iar după-amiaza e a ta. Vrei s-o păstrăm așa?",
    "en": "Hi Matei. Your day looks calm: the dentist is at ten, and the rest of the afternoon is yours. Want me to keep it that way?",
}
# What she is heard saying, cloned from the anchor, as in a real reply.
LINES = {
    "en": ("en", "Done. I moved the dentist appointment to Friday at eleven, and I'll remind you Thursday evening. Anything else?"),
    "ro": ("ro", "Gata. Am mutat programarea la dentist vineri la unsprezece și îți reamintesc joi seara. Mai e ceva?"),
    "ro-long": ("ro", "Mâine dimineață ai trei lucruri: la nouă și jumătate întâlnirea cu Dan la cafenea, "
                "apoi trebuie să trimiți ofertele până la prânz. Seara e liberă, așa că poți să te odihnești."),
}

# (name, description, seed, anchor language). "f" = female, "ya" = young adult.
CANDIDATES = [
    ("ro-low-1", "female, young adult, low pitch", 101, "ro"),
    ("ro-low-2", "female, young adult, low pitch", 202, "ro"),
    ("ro-low-3", "female, young adult, low pitch", 303, "ro"),
    ("ro-low-4", "female, young adult, low pitch", 404, "ro"),
    ("ro-vlow-1", "female, young adult, very low pitch", 505, "ro"),
    ("ro-vlow-2", "female, young adult, very low pitch", 606, "ro"),
    ("ro-mod-1", "female, young adult, moderate pitch", 707, "ro"),
    ("ro-mod-2", "female, young adult, moderate pitch", 808, "ro"),
    ("ro-mid-1", "female, middle-aged, low pitch", 909, "ro"),
    ("ro-mid-2", "female, middle-aged, moderate pitch", 1010, "ro"),
    ("en-can-1", "female, young adult, low pitch, canadian accent", 1111, "en"),
    ("en-us-1", "female, young adult, low pitch, american accent", 1212, "en"),
]
# Today's voice, for comparison: its anchor is the clip the server uses.
BASELINE = ("now-b-warm-low", HERE / "voice" / "ava.wav", (HERE / "voice" / "ava.txt").read_text(encoding="utf-8").strip())


def seed(n: int) -> None:
    random.seed(n)
    np.random.seed(n)
    torch.manual_seed(n)
    torch.cuda.manual_seed_all(n)


def main() -> None:
    only = set(sys.argv[1:])
    OUT.mkdir(parents=True, exist_ok=True)
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map="cuda:0", dtype=torch.float16)
    meta = {}

    def gen(path: Path, **kw) -> float:
        t0 = time.time()
        audio = model.generate(num_step=16, **kw)[0]  # 16 steps, as the voice server uses
        sf.write(path, audio, RATE)
        took = time.time() - t0
        print(f"{path.parent.name}/{path.name}: {len(audio) / RATE:.1f} s in {took:.1f} s", flush=True)
        return took

    def lines(d: Path, ref: Path, ref_text: str, s: int) -> None:
        prompt = model.create_voice_clone_prompt(ref_audio=str(ref), ref_text=ref_text)
        for key, (lang, text) in LINES.items():
            seed(s)
            gen(d / f"{key}.wav", text=text, language=lang, voice_clone_prompt=prompt)

    name, ref, ref_text = BASELINE
    if not only or name in only:
        d = OUT / name
        d.mkdir(exist_ok=True)
        shutil.copyfile(ref, d / "anchor.wav")
        lines(d, ref, ref_text, 23)
        meta[name] = {"description": "today's voice: female, young adult, low pitch, american accent", "seed": 23, "anchor": "en"}

    for name, instruct, s, lang in CANDIDATES:
        if only and name not in only:
            continue
        d = OUT / name
        d.mkdir(exist_ok=True)
        seed(s)
        gen(d / "anchor.wav", text=ANCHOR[lang], language=lang, instruct=instruct)
        lines(d, d / "anchor.wav", ANCHOR[lang], s)
        meta[name] = {"description": instruct, "seed": s, "anchor": lang}

    old = json.loads((OUT / "candidates.json").read_text(encoding="utf-8")) if (OUT / "candidates.json").exists() else {}
    (OUT / "candidates.json").write_text(json.dumps({**old, **meta}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"peak graphics memory: {torch.cuda.max_memory_allocated() / 2**30:.2f} GiB")


if __name__ == "__main__":
    main()
