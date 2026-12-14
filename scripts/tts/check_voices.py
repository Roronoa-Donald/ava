"""Checks every clip in tts/samples2 with the local Whisper and writes index.html to listen.

Whisper (the server Ava runs for his speech, 127.0.0.1:8178) transcribes each clip; the
score is how close that is to what she was meant to say (1.0 = word for word). It catches
mumbled words and non-speech, not whether a voice is pleasant: that is for your own ear.

  tts\\.venv\\Scripts\\python.exe -I scripts\\tts\\check_voices.py
"""

import difflib
import html
import io
import json
import os
import re
import sys
import unicodedata
import urllib.request
import uuid
from pathlib import Path

import soundfile as sf
from scipy.signal import resample_poly

ROOT = Path(os.environ.get("AVA_TTS_DIR", str(Path(__file__).resolve().parents[2] / "tts")))
OUT = ROOT / "samples2"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from find_voice import ANCHOR, LINES  # noqa: E402

WHISPER = "http://127.0.0.1:8178/inference"
GOOD = 0.9


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def transcribe(path: Path, lang: str) -> str:
    data, rate = sf.read(path, dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    wav = io.BytesIO()
    sf.write(wav, resample_poly(data, 16000, rate) if rate != 16000 else data, 16000, format="WAV", subtype="PCM_16")
    b = uuid.uuid4().hex
    body = b"".join([
        f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode(), wav.getvalue(), b"\r\n",
        f'--{b}\r\nContent-Disposition: form-data; name="language"\r\n\r\n{lang}\r\n'.encode(),
        f'--{b}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\njson\r\n--{b}--\r\n'.encode(),
    ])
    req = urllib.request.Request(WHISPER, body, {"content-type": f"multipart/form-data; boundary={b}"})
    return json.loads(urllib.request.urlopen(req, timeout=120).read())["text"].strip()


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    meta =json.loads((OUT / "candidates.json").read_text(encoding="utf-8"))
    results = {}
    for name, m in meta.items():
        d = OUT / name
        clips = {"anchor": (m["anchor"], ANCHOR[m["anchor"]]) if name != "now-b-warm-low" else None, **LINES}
        results[name] = {}
        for key, want in clips.items():
            if want is None or not (d / f"{key}.wav").exists():
                continue
            lang, text = want
            heard = transcribe(d / f"{key}.wav", lang)
            score = difflib.SequenceMatcher(None, norm(text), norm(heard)).ratio()
            results[name][key] = {"score": round(score, 3), "heard": heard}
            print(f"{name:16} {key:8} {score:.2f}  {heard[:90]}", flush=True)
    (OUT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")

    rows = []
    for name, m in meta.items():
        r = results[name]
        worst = min((v["score"] for v in r.values()), default=0)
        ok = worst >= GOOD
        cells = []
        for key in ["en", "ro", "ro-long"]:
            v = r.get(key)
            tip = html.escape(f"Whisper heard: {v['heard']}") if v else ""
            mark = f"<span class='{'ok' if v and v['score'] >= GOOD else 'bad'}' title='{tip}'>{v['score']:.2f}</span>" if v else ""
            cells.append(f"<td><audio controls preload='none' src='{name}/{key}.wav'></audio><br>{mark}</td>")
        label = "Her voice today" if name.startswith("now-") else name
        rows.append(
            f"<tr class='{'' if ok else 'dropped'}'><th>{html.escape(label)}<br><small>{html.escape(m['description'])}, seed {m['seed']}, "
            f"anchored in {'Romanian' if m['anchor'] == 'ro' else 'English'}</small>{'' if ok else '<br><small class=bad>Whisper misheard a clip</small>'}</th>"
            + "".join(cells) + "</tr>"
        )
    page = f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Ava's voice, round 2</title>
<style>
body{{font:15px/1.45 system-ui,sans-serif;background:#0b0d12;color:#e8e8ec;margin:0;padding:32px}}
h1{{font-weight:600;margin:0 0 6px}} p{{color:#a9adb8;max-width:70ch}}
table{{border-collapse:collapse;margin-top:18px}} th,td{{padding:12px 14px;text-align:left;vertical-align:top;border-top:1px solid #20242e}}
th small{{color:#8a8f9c;font-weight:400}} audio{{width:250px;height:34px}}
.ok{{color:#7fd49a}} .bad{{color:#e88a7a}} tr.dropped{{opacity:.45}} thead th{{color:#a9adb8;font-weight:500}}
tr:first-of-type th{{color:#c9b6ff}}
</style>
<h1>Ava's voice, round 2</h1>
<p>Every row is an invented voice (no real person), heard exactly as Ava would speak: cloned from its own anchor clip.
The first row is her voice today. Numbers are how closely the local Whisper understood the clip (1.00 = word for word);
greyed rows had a misheard clip. Whisper can't judge warmth or accent: that's for your ear.</p>
<table><thead><tr><th>Voice</th><th>English reply</th><th>Romanian reply</th><th>Romanian, longer</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table>
<p><small>English: “{html.escape(LINES['en'][1])}”<br>Romanian: “{html.escape(LINES['ro'][1])}”<br>Longer: “{html.escape(LINES['ro-long'][1])}”</small></p>
</html>"""
    (OUT / "index.html").write_text(page, encoding="utf-8")
    print("wrote", OUT / "index.html")


if __name__ == "__main__":
    main()
