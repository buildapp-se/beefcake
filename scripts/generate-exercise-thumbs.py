"""Bygger public/exdb/<id>.webp: startbilden för varje övning i 320 px bredd.

Korten på /ovningar är 160 till 230 px breda men laddade källans 850 px-bild (cirka 67 kB styck).
Bilderna tas från samma commit som EXERCISE_DB_COMMIT i src/lib/exerciseDb.ts, efter att
generate-exercise-db.py har körts. En bild som redan finns hämtas inte igen: byts commit,
töm public/exdb först. Kör: uv run --no-project --with pillow python scripts/generate-exercise-thumbs.py
"""
import io
import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "exdb"
COMMIT = re.search(r"EXERCISE_DB_COMMIT = '([0-9a-f]{40})'", (ROOT / "src" / "lib" / "exerciseDb.ts").read_text(encoding="utf-8")).group(1)
IDS = [e["id"] for e in json.loads((ROOT / "src" / "data" / "exerciseDb.json").read_text(encoding="utf-8"))]


def build(exercise_id: str) -> None:
    target = OUT / f"{exercise_id}.webp"
    if target.exists():
        return
    url = f"https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@{COMMIT}/exercises/{exercise_id}/0.jpg"
    with urllib.request.urlopen(url, timeout=60) as resp:
        image = Image.open(io.BytesIO(resp.read())).convert("RGB")
    image.thumbnail((320, 320), Image.Resampling.LANCZOS)
    image.save(target, "WEBP", quality=60, method=6)


OUT.mkdir(parents=True, exist_ok=True)
with ThreadPoolExecutor(8) as pool:
    list(pool.map(build, IDS))
for stale in {p.stem for p in OUT.glob("*.webp")} - set(IDS):
    (OUT / f"{stale}.webp").unlink()
files = list(OUT.glob("*.webp"))
print(f"{len(files)} av {len(IDS)} bilder, {sum(f.stat().st_size for f in files) // 1024} kB -> {OUT}")
