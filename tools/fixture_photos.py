"""
Download the free stock photos the demo covers are made from (optional).

The photos are listed, with credits, in tools/demo_photos.json: Unsplash
photos served by Lorem Picsum, free under the Unsplash License. They land in
fixtures/photos/ (not committed). With them there, tools/fixture_art.py builds
photo covers; without them it draws simple poster covers instead.

    python tools/fixture_photos.py
"""

import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "tools" / "demo_photos.json"
DEST = ROOT / "fixtures" / "photos"
SIZE = 640


def fetch(pid: int) -> bool:
    f = DEST / f"{pid}.jpg"
    if f.exists() and f.stat().st_size > 0:
        return True
    req = urllib.request.Request(f"https://picsum.photos/id/{pid}/{SIZE}/{SIZE}", headers={"User-Agent": "rewrapped-demo"})
    try:
        data = urllib.request.urlopen(req, timeout=30).read()
    except OSError as e:
        print(f"  photo {pid}: {e}")
        return False
    if not data.startswith(b"\xff\xd8"):  # only keep real JPEGs
        print(f"  photo {pid}: not a JPEG, skipped")
        return False
    f.write_bytes(data)
    return True


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    spec = json.loads(LIST.read_text(encoding="utf-8"))
    ids = [p["id"] for group in ("covers", "artists") for p in spec[group]]
    with ThreadPoolExecutor(8) as ex:
        ok = sum(ex.map(fetch, ids))
    print(f"demo photos: {ok} of {len(ids)} in {DEST.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
