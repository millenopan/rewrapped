"""
Placeholder artwork for the fixture: a cover per catalog item, so the frontend
can be checked with images, cover colours and previews — offline. Covers are
made from the free demo photos when tools/fixture_photos.py has fetched them
(else simple drawn posters; --no-photos forces those).
Every item gets art and every song a stand-in preview; pass --gaps to leave
1 item in 8 without art (to check the fallbacks).
Also made-up Deezer popularity and album sizes (tracks_total, runtime_min).

    python tools/fixture_art.py [--gaps]   (after building fixtures/output)
"""

import colorsys
import hashlib
import json
import shutil
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "output"
ART = ROOT / "fixtures" / "media" / "artwork"


def svg(seed: str, kind: str) -> tuple[str, str]:
    """A made-up cover: one of a few simple poster styles, coloured from the seed."""
    h = int(hashlib.sha1(seed.encode()).hexdigest(), 16)
    hue = (h % 360) / 360
    hx = lambda hh, l, s: "#%02x%02x%02x" % tuple(int(c * 255) for c in colorsys.hls_to_rgb(hh % 1, l, s))
    c1, c2 = hx(hue, 0.30, 0.55), hx(hue + 0.08, 0.55, 0.70)
    c3, c4 = hx(hue + 0.5, 0.66, 0.75), hx(hue - 0.06, 0.88, 0.50)
    bits = lambda k, n: (h >> k) % n
    defs = (f'<defs><linearGradient id="g" x1="0" y1="0" x2="{bits(3, 2)}" y2="1">'
            f'<stop offset="0" stop-color="{c2}"/><stop offset="1" stop-color="{c1}"/></linearGradient></defs>')
    body = [f'<rect width="600" height="600" fill="url(#g)"/>']
    if kind == "artist":  # a soft portrait silhouette
        body.append(f'<circle cx="300" cy="300" r="{230 + bits(5, 40)}" fill="{c3}" opacity="0.18"/>')
        body.append(f'<circle cx="300" cy="245" r="105" fill="{c4}" opacity="0.92"/>'
                    f'<path d="M80 600 C100 430 200 370 300 370 C400 370 500 430 520 600 Z" fill="{c4}" opacity="0.92"/>')
    else:
        style = bits(11, 6)
        if style == 0:    # sunset: a sun cut by stripes
            body.append(f'<circle cx="300" cy="{330 + bits(7, 60)}" r="170" fill="{c4}"/>')
            body += [f'<rect x="0" y="{360 + k * 34}" width="600" height="{6 + k * 3}" fill="{c1}"/>' for k in range(6)]
        elif style == 1:  # rings
            cx, cy = 150 + bits(7, 300), 150 + bits(9, 300)
            body += [f'<circle cx="{cx}" cy="{cy}" r="{60 + k * 55}" fill="none" stroke="{c4 if k % 2 else c3}" '
                     f'stroke-width="18" opacity="{0.85 - k * 0.12:.2f}"/>' for k in range(6)]
        elif style == 2:  # waves
            for k in range(7):
                y, a = 150 + k * 60, 20 + bits(k + 3, 30)
                body.append(f'<path d="M0 {y} Q150 {y - a} 300 {y} T600 {y} V600 H0 Z" fill="{c4 if k % 2 else c3}" '
                            f'opacity="{0.18 + k * 0.1:.2f}"/>')
        elif style == 3:  # tiles
            for r_ in range(3):
                for c_ in range(3):
                    o = 0.15 + bits(r_ * 3 + c_ + 2, 70) / 100
                    body.append(f'<rect x="{40 + c_ * 180}" y="{40 + r_ * 180}" width="160" height="160" rx="18" '
                                f'fill="{c4 if (r_ + c_) % 2 else c3}" opacity="{o:.2f}"/>')
        elif style == 4:  # split: a diagonal and a moon
            body.append(f'<path d="M0 {420 + bits(6, 120)} L600 {120 + bits(8, 120)} V600 H0 Z" fill="{c1}" opacity="0.8"/>')
            body.append(f'<circle cx="{200 + bits(9, 200)}" cy="200" r="90" fill="{c4}"/>')
        else:             # soft blobs
            for k in range(5):
                body.append(f'<circle cx="{bits(k * 7, 600)}" cy="{bits(k * 5 + 3, 600)}" r="{80 + bits(k * 3, 180)}" '
                            f'fill="{c4 if k % 2 else c3}" opacity="{0.2 + k * 0.12:.2f}"/>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">'
            f'{defs}{"".join(body)}</svg>'), c1


PHOTOS = ROOT / "fixtures" / "photos"
FONTS = ["seguibl.ttf", "segoeuib.ttf", "arialbd.ttf", "Arial Bold.ttf", "Helvetica.ttc", "DejaVuSans-Bold.ttf"]


def font(size):
    from PIL import ImageFont
    for name in FONTS:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


class PhotoCovers:
    """Covers made from the free demo photos (tools/fixture_photos.py): a square
    crop, light grading, and on some covers the title in one of a few layouts.
    Artist pictures are duotoned in their own colour, so no two look alike."""

    def __init__(self, spec):
        have = lambda g: [p["id"] for p in spec[g] if (PHOTOS / f"{p['id']}.jpg").exists()]
        self.covers, self.faces = have("covers"), have("artists")
        self.used = {}

    def ok(self):
        return len(self.covers) >= 20 and self.faces

    def pick(self, pool, seed, n):
        # the first items each get their own photo; later ones share at random
        return pool[n % len(pool)] if n < len(pool) else pool[int(hashlib.sha1(seed.encode()).hexdigest()[:6], 16) % len(pool)]

    def make(self, seed, kind, title, artist, n):
        from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps, ImageStat
        h = int(hashlib.sha1(seed.encode()).hexdigest(), 16)
        if kind == "artist":
            pid = self.pick(self.faces + self.covers[::3], seed, n)
            img = Image.open(PHOTOS / f"{pid}.jpg").convert("RGB").resize((600, 600), Image.LANCZOS)
            hue = (h % 360) / 360
            dark = tuple(int(c * 255) for c in colorsys.hls_to_rgb(hue, 0.12, 0.6))
            light = tuple(int(c * 255) for c in colorsys.hls_to_rgb((hue + 0.08) % 1, 0.78, 0.7))
            img = ImageOps.colorize(ImageOps.autocontrast(img.convert("L"), cutoff=2), dark, light)
        else:
            pid = self.pick(self.covers, seed, n)
            img = Image.open(PHOTOS / f"{pid}.jpg").convert("RGB")
            if h % 2:
                img = ImageOps.mirror(img)
            img = img.resize((600, 600), Image.LANCZOS)
            img = ImageEnhance.Color(img).enhance(0.85 + (h >> 4) % 50 / 100)
            img = ImageEnhance.Contrast(img).enhance(1.05 + (h >> 8) % 15 / 100)
            style = (h >> 12) % 5
            d = ImageDraw.Draw(img, "RGBA")
            if style == 1:      # title low, over a soft shade
                shade = Image.new("L", (1, 600)); shade.putdata([max(0, int((y - 330) * 0.75)) for y in range(600)])
                img.paste(Image.new("RGB", (600, 600), (0, 0, 0)), (0, 0), shade.resize((600, 600)))
                d = ImageDraw.Draw(img, "RGBA")
                d.text((44, 470), artist.upper(), font=font(24), fill=(255, 255, 255, 200))
                d.text((40, 500), title, font=font(56), fill="white")
            elif style == 2:    # small caps title, top centre
                d.text((300, 60), title.upper(), font=font(46), fill="white", anchor="mm",
                       stroke_width=3, stroke_fill=(0, 0, 0, 150))
                d.text((300, 108), artist, font=font(26), fill="white", anchor="mm",
                       stroke_width=2, stroke_fill=(0, 0, 0, 140))
            elif style == 3:    # framed, with a label strip
                d.rectangle((22, 22, 577, 577), outline="white", width=6)
                d.rectangle((22, 500, 577, 577), fill=(250, 248, 240, 235))
                d.text((44, 538), title, font=font(30), fill=(20, 20, 20), anchor="lm")
            # styles 0 and 4: the photo alone, like many real covers
        color = ImageStat.Stat(img.resize((24, 24))).mean
        color = "#%02x%02x%02x" % tuple(int(c * 0.7) for c in color[:3])
        return img, color


def main():
    cat = json.loads((OUT / "catalog.json").read_text(encoding="utf-8"))
    for sub in ("tracks", "albums", "artists"):
        (ART / sub).mkdir(parents=True, exist_ok=True)
    previews = sorted((ROOT / "fixtures" / "media").glob("preview*.wav"))
    for f in previews:
        shutil.copy(f, ART / f.name)
    gaps = "--gaps" in sys.argv  # leave 1 item in 8 without art, to check the fallbacks
    art = {}
    photos = PhotoCovers(json.loads((ROOT / "tools" / "demo_photos.json").read_text(encoding="utf-8")))
    use_photos = photos.ok() and "--no-photos" not in sys.argv
    made, order = {}, {"album": 0, "artist": 0}
    # albums and artists in order of their listening, so the top ones get their own photos
    ranked = {}
    try:
        st = json.loads((OUT / "stats.json").read_text(encoding="utf-8"))
        for p in [st.get("lifetime") or {}, *(st.get("per_year") or {}).values()]:
            for lst in ("top_artists", "top_albums", "top_tracks"):
                for r, x in enumerate(p.get(lst) or []):
                    k = x["key"]
                    ranked[k] = min(ranked.get(k, 9e9), r)
    except (OSError, ValueError, KeyError):
        pass
    titles = {}
    for key, it in cat.items():
        if it["kind"] == "album":
            titles[key] = (it["name"], it["artist"])
        elif it["kind"] == "track" and it.get("album_key"):
            titles.setdefault(it["album_key"], (it.get("album") or it["name"], it["artist"]))
    rank = lambda kv: min(ranked.get(kv[0], 9e9), ranked.get(kv[1].get("album_key"), 9e9))
    for i, (key, it) in enumerate(sorted(cat.items(), key=rank)):
        if gaps and i % 8 == 7:
            continue
        seed = it.get("album_key") or key  # a track shares its album's cover
        kind = "artist" if it["kind"] == "artist" else "album"
        if seed not in made:
            stem = hashlib.sha1(seed.encode()).hexdigest()[:16]
            if use_photos:
                title, artist = titles.get(seed, (it["name"], it.get("artist", "")))
                img, color = photos.make(seed, kind, title, artist, order[kind])
                order[kind] += 1
                name = stem + ".jpg"
                img.save(ART / (kind + "s") / name, quality=86, optimize=True)
            else:
                body, color = svg(seed, it["kind"])
                name = stem + ".svg"
                (ART / (kind + "s") / name).write_text(body, encoding="utf-8")
            made[seed] = (f"/artwork/{kind}s/{name}", color)
        img_url, color = made[seed]
        art[key] = {"img": img_url, "color": color, "source": "fixture"}
        if it["kind"] == "track" and previews:  # every song gets one of the stand-in previews
            art[key]["preview"] = "/artwork/" + previews[int(hashlib.sha1(key.encode()).hexdigest()[:4], 16) % len(previews)].name
    # made-up Deezer popularity, so the rarity scene has something to show
    for key, it in cat.items():
        if it["kind"] == "track" and it.get("pop"):
            h = int(hashlib.sha1(key.encode()).hexdigest()[:8], 16)
            art.setdefault(key, {})["dz_rank"] = 20_000 + h % 880_000
            ak = "ar:" + " ".join(unicodedata.normalize("NFKC", str(it["artist"])).casefold().split())
            ha = int(hashlib.sha1(ak.encode()).hexdigest()[:8], 16)
            art.setdefault(ak, {})["dz_fans"] = 300 + (ha % 2_000_000) * (ha % 7) // 6
    # made-up album sizes (fetch_artwork reads them off Spotify's album page),
    # so the album-completion rule can be checked: about 1 album in 5 has
    # every song played, 1 in 6 has no size at all (exercises the fallback)
    played = {}
    try:
        stats = json.loads((OUT / "stats.json").read_text(encoding="utf-8"))
        periods = [stats.get("lifetime") or {}, *(stats.get("per_year") or {}).values()]
        for p in periods:
            for al in p.get("top_albums") or []:
                played[al["key"]] = max(played.get(al["key"], 0), al.get("tracks_played") or 0)
    except (OSError, ValueError, KeyError, AttributeError):
        pass
    for key, it in cat.items():
        if it["kind"] != "album":
            continue
        h = int(hashlib.sha1(("size" + key).encode()).hexdigest()[:8], 16)
        if h % 6 == 5:
            continue
        songs = max(played.get(key, 0), sum(1 for t in cat.values() if t.get("album_key") == key), 1)
        total = songs + (h >> 4) % 5
        entry = art.setdefault(key, {})
        entry["tracks_total"] = total
        entry["runtime_min"] = round(total * (2.6 + (h >> 8) % 150 / 100), 1)
    (OUT / "artwork.json").write_text(json.dumps(art, ensure_ascii=False), encoding="utf-8")
    print(f"fixture art: {len(art)} of {len(cat)} items")


if __name__ == "__main__":
    main()
