"""
Rewrapped — artwork + 30-second previews.

Resolves every item in <out>/catalog.json by its exact Spotify ID, so a
cover can never belong to a different song with the same name:

  tracks   open.spotify.com/embed/track/<id>  -> 640px cover, cover colour,
           artist IDs, 30 s preview (p.scdn.co, stable, no token)
  albums   the embed page of a track from that album (same cover); then
           the album's own embed page (its ID comes from the track page's
           music:album tag) for the track count and running time
  artists  the artist ID taken from one of THEIR OWN tracks' embed pages
           (so two artists with the same name can't be confused), then
           open.spotify.com/oembed for the artist photo (upsized to 640px)

Fallback: oEmbed thumbnail for a track whose embed page fails. Previews are
Spotify's only; a song without one is checked again after PREVIEW_RECHECK_DAYS.
Deezer is used for popularity only (song rank, artist fans: the rarity scene).

No API keys, no developer quota. Requests are paced (~2/s) and every
response is cached in <out>/.fetch_cache/, so re-runs only fetch what's
new. artwork.json is saved as it goes and always on exit, so an interrupted
run just continues where it stopped. Manual fixes live in data/overrides.json
(the review page writes it).

In-process use (launcher / server):  update(out_dir, art_dir, overrides, progress)

Usage:
  python fetch_artwork.py                     # output/catalog.json
  python fetch_artwork.py --out fixtures/output --art fixtures/media/artwork --offline
  python fetch_artwork.py --verbose           # print item names
  python fetch_artwork.py --refetch KEY ...   # ignore the cache for keys
"""

import argparse
import datetime
import hashlib
import http.client
import json
import os
import random
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).parent            # used for the CLI defaults only
ART_DIR = ROOT / "data" / "artwork"     # default image folder (server.py sets it)
OVERRIDES = ROOT / "data" / "overrides.json"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
# open.spotify.com/track/<id> only includes its <meta music:album> tag for
# clients that don't look like a browser, so that one page goes out as us.
PLAIN_UA = "Rewrapped/1.0"
TIMEOUT = 15
MIN_GAP = 0.6            # seconds between requests to one host (be gentle)
MAX_RETRIES = 3
STOP_AFTER_ERRORS = 8    # consecutive hard failures -> save and stop
SAVE_EVERY = 20          # seconds between progress saves of artwork.json
PREVIEW_RECHECK_DAYS = 30
# artwork.json fields that describe the song/album itself rather than its
# picture: keep these when an image is replaced or cleared (server.py)
KEEP_FIELDS = ("preview", "no_preview", "preview_checked", "spotify_id", "tracks_total",
               "runtime_min", "dz_rank", "dz_artist", "dz_same_artist", "dz_fans")
NEXT_DATA = re.compile(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', re.S)
MUSIC_ALBUM = re.compile(r'<meta name="music:album" content="https://open\.spotify\.com/album/([A-Za-z0-9]{22})"')
ALBUM_640 = ("ab67616d00001e02", "ab67616d00004851")
ARTIST_640 = ("ab67616100005174", "ab6761610000f178")


class Stop(Exception):
    pass


# ---------------------------------------------------------------- http

_last = {}


def _pace(host):
    gap = MIN_GAP - (time.monotonic() - _last.get(host, 0))
    if gap > 0:
        time.sleep(gap + random.uniform(0, 0.12))
    _last[host] = time.monotonic()


def http_get(url, accept_json=False, ua=UA, max_bytes=None):
    """Body of url (text, or parsed JSON), None on 404. Retries timeouts and
    5xx/429; anything else raises (the caller's Guard counts it)."""
    host = urllib.parse.urlparse(url).netloc
    for attempt in range(MAX_RETRIES + 1):
        _pace(host)
        req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Language": "en"})
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                body = r.read(max_bytes) if max_bytes else r.read()
                return json.loads(body) if accept_json else body.decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (429, 500, 502, 503, 504) and attempt < MAX_RETRIES:
                if e.code == 429:  # told to slow down: stay slower for the rest of the run
                    global MIN_GAP
                    MIN_GAP = min(MIN_GAP * 1.5, 4.0)
                try:
                    wait = int(e.headers.get("Retry-After", ""))
                except ValueError:
                    wait = 2 ** (attempt + 1)
                if wait > 120:
                    raise Stop(f"{host} asked us to wait {wait}s — stopping; re-run later")
                time.sleep(wait)
                continue
            raise
        except (OSError, http.client.HTTPException):  # URLError, timeouts, dropped connections
            if attempt < MAX_RETRIES:
                time.sleep(2 ** attempt)
                continue
            raise
    return None


def download(url, dest: Path):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        data = r.read()
    if len(data) < 500:
        raise ValueError("image too small")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".part")
    tmp.write_bytes(data)
    os.replace(tmp, dest)  # never leave a half image that looks finished


# ---------------------------------------------------------------- matching

def norm(s) -> str:
    s = unicodedata.normalize("NFKC", str(s or "")).casefold()
    return " ".join(s.split())


def loose(s) -> str:
    """For fuzzy checks only (Deezer, album names): drop accents, (feat. …),
    ' - Remastered …' suffixes and punctuation."""
    s = unicodedata.normalize("NFKD", norm(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"\s[-–]\s.*(remaster|version|edit|live|mix|mono|stereo).*$", "", s)
    s = re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", s)
    s = re.sub(r"[^\w\s]", " ", s)
    return " ".join(s.split())


def upsize(url, small_prefixes, big):
    if not url:
        return url
    for p in small_prefixes:
        url = url.replace(p, big)
    return url


def spotify_id(uri):
    return uri.rsplit(":", 1)[-1] if uri else None


# ---------------------------------------------------------------- sources

class Sources:
    def __init__(self, cache_dir: Path, offline=False, refetch=()):
        self.dir = cache_dir
        self.dir.mkdir(parents=True, exist_ok=True)
        self.offline = offline
        self.refetch = set(refetch)
        self.calls = 0

    def _cached(self, name, fetch, fresh=False):
        """fetch() once and remember the answer on disk. fresh=True asks the
        network again (offline: falls back to the remembered answer)."""
        path = self.dir / (hashlib.sha1(name.encode()).hexdigest()[:20] + ".json")
        if path.exists() and ((not fresh and name not in self.refetch) or self.offline):
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):  # half-written by a killed run: fetch again
                pass
        if self.offline:
            return None
        self.calls += 1
        value = fetch()
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
        return value

    def embed(self, kind, sid, fresh=False):
        """Parsed entity from open.spotify.com/embed/<kind>/<id>, or {} if gone.
        Albums also get `tracks`: [{uri, duration}] from the page's track list."""
        def fetch():
            html = http_get(f"https://open.spotify.com/embed/{kind}/{sid}")
            m = NEXT_DATA.search(html or "")
            if not m:
                return {}
            try:
                e = json.loads(m.group(1))["props"]["pageProps"]["state"]["data"]["entity"]
            except (KeyError, TypeError, ValueError):
                return {}
            vi = e.get("visualIdentity") or {}
            imgs = sorted(vi.get("image") or [], key=lambda i: -(i.get("maxWidth") or 0))
            bg = vi.get("backgroundBase") or {}
            out = {
                "name": e.get("name"),
                "artists": [{"name": a.get("name"), "id": spotify_id(a.get("uri"))} for a in e.get("artists") or []],
                "image": imgs[0]["url"] if imgs else None,
                "color": "#%02x%02x%02x" % (bg["red"], bg["green"], bg["blue"]) if "red" in bg else None,
                "preview": (e.get("audioPreview") or {}).get("url"),
                "duration": e.get("duration"),
            }
            if kind == "album":
                out["tracks"] = [{"uri": t.get("uri"), "duration": t.get("duration")}
                                 for t in e.get("trackList") or [] if isinstance(t, dict)]
            return out
        return self._cached(f"embed:{kind}:{sid}", fetch, fresh) or {}

    def album_of(self, track_sid):
        """Spotify album ID of a track, from the <meta music:album> tag of its
        public page (only the first 64 KB are read; the tag is in <head>)."""
        def fetch():
            html = http_get(f"https://open.spotify.com/track/{track_sid}", ua=PLAIN_UA, max_bytes=65536)
            if html is None:
                return {"album": None}
            m = MUSIC_ALBUM.search(html)
            if not m and 'property="og:title"' not in html:
                # not the page we expect (a browser-only shell?): don't remember "no album"
                raise ValueError("track page without metadata")
            return {"album": m.group(1) if m else None}
        return (self._cached(f"albumof:{track_sid}", fetch) or {}).get("album")

    def oembed(self, kind, sid):
        def fetch():
            url = "https://open.spotify.com/oembed?url=" + urllib.parse.quote(f"https://open.spotify.com/{kind}/{sid}")
            d = http_get(url, accept_json=True) or {}
            return {"title": d.get("title"), "image": d.get("thumbnail_url")}
        return self._cached(f"oembed:{kind}:{sid}", fetch) or {}

    def deezer_info(self, title, artist, duration_ms):
        """Deezer's popularity rank and artist id for this song, or None.
        Tries a strict search, then a plain one, then the title alone, and
        accepts a result only when two of title, artist and length agree
        (length within 2 s; within 1 s when it's title that differs, e.g. a
        romanised title for a Japanese song)."""
        def search(q):
            def fetch():
                d = http_get("https://api.deezer.com/search/track?limit=15&q=" + urllib.parse.quote(q), accept_json=True) or {}
                return [{"id": r.get("id"), "title": r.get("title"), "artist": (r.get("artist") or {}).get("name"),
                         "artist_id": (r.get("artist") or {}).get("id"), "duration": r.get("duration"),
                         "rank": r.get("rank")} for r in d.get("data") or []]
            return self._cached("dzsearch:" + q, fetch) or []

        lt, la = loose(title), loose(artist)

        def same_title(x):
            x = loose(x)
            return bool(x) and (x == lt or (min(len(x), len(lt)) >= 4 and (x.startswith(lt) or lt.startswith(x))))

        def same_artist(x):
            x = loose(x)
            return bool(x) and (x == la or (min(len(x), len(la)) >= 3 and (x in la or la in x)))

        def gap(r):
            return abs(r["duration"] * 1000 - duration_ms) if duration_ms and r.get("duration") else None

        queries = [f'artist:"{artist}" track:"{title}"', f"{artist} {lt or title}", f'track:"{title}"']
        for q in queries:
            for r in search(q):
                if r.get("rank") is None:
                    continue
                t, ar, g = same_title(r["title"]), same_artist(r["artist"]), gap(r)
                if (t and ar) or (t and g is not None and g <= 2000) or (ar and g is not None and g <= 1000):
                    return {"rank": r["rank"], "artist_id": r["artist_id"], "same_artist": ar}
        return None

    def deezer_fans(self, artist_id):
        def fetch():
            d = http_get(f"https://api.deezer.com/artist/{artist_id}", accept_json=True) or {}
            return {"fans": d.get("nb_fan"), "name": d.get("name")}
        return (self._cached(f"dzartist:{artist_id}", fetch) or {}).get("fans")


# ---------------------------------------------------------------- resolve

def store(art_index, key, kind, url, color=None, source="spotify", art_dir=None):
    """Download one image into <art_dir>/<kind>/ (default ART_DIR) and index it."""
    if not url:
        return False
    fname = hashlib.sha1(f"{key}|{url}".encode()).hexdigest()[:16] + ".jpg"
    dest = Path(art_dir or ART_DIR) / kind / fname
    if not dest.exists():
        try:
            download(url, dest)
        except Exception:
            return False
    entry = art_index.setdefault(key, {})
    entry.update({"img": f"/artwork/{kind}/{fname}", "source": source})
    if color:
        entry["color"] = color
    return True


class Guard:
    """Runs one lookup; a network/parse problem costs that item only. Too many
    failures in a row (offline, blocked) raise Stop so the run saves and ends."""

    def __init__(self, log):
        self.log = log
        self.errors = 0

    def __call__(self, fn, *a, **kw):
        try:
            v = fn(*a, **kw)
            self.errors = 0
            return v
        except Stop:
            raise
        except Exception as e:  # noqa: BLE001 — anything one item throws
            self.errors += 1
            self.log(f"  error: {type(e).__name__}: {e}")
            if self.errors >= STOP_AFTER_ERRORS:
                raise Stop(f"{self.errors} errors in a row ({type(e).__name__}: {e})")
            return None


def _today():
    return datetime.date.today().isoformat()


def preview_due(entry, offline):
    """Should we (re)look for this song's Spotify preview?"""
    if entry.get("preview"):
        return False
    if not entry.get("no_preview"):
        return True                      # never checked
    if offline:
        return False                     # a recheck needs the network
    try:
        last = datetime.date.fromisoformat(entry.get("preview_checked") or "")
    except ValueError:
        return True                      # checked before dates were kept
    return (datetime.date.today() - last).days >= PREVIEW_RECHECK_DAYS


def migrate(art):
    """Drop what older versions wrote that nothing uses any more: Deezer
    preview ids (only Spotify previews play now). Such songs are marked
    'no preview, date unknown' so the next online run checks Spotify again."""
    for entry in art.values():
        if isinstance(entry, dict) and entry.pop("deezer_id", None) is not None and not entry.get("preview"):
            entry["no_preview"] = True
            entry.pop("preview_checked", None)
        if isinstance(entry, dict):
            entry.pop("dz_none", None)


def run(catalog, art, src: Sources, overrides, log, guard=None, tick=None, art_dir=None):
    """Covers, previews and artist photos for every catalog item."""
    stats = {"track": [0, 0], "album": [0, 0], "artist": [0, 0], "preview": [0, 0]}
    guard = guard or Guard(log)
    tick = tick or (lambda label: None)

    def entities(uris, fresh=False):
        """Embed pages of a song's URIs (single + album version...), lazily."""
        for uri in uris or []:
            if uri:
                e = guard(src.embed, "track", spotify_id(uri), fresh=fresh)
                if e:
                    yield e

    items = list(catalog.items())
    # tracks + albums first (one embed page each), artists last (reuse those pages)
    order = {"track": 0, "album": 1, "artist": 2}
    items.sort(key=lambda kv: order.get(kv[1].get("kind"), 3))
    for key, it in items:
        kind = it.get("kind")
        tick("Covers and previews")
        if kind not in order:
            continue

        ov = overrides.get(key)
        if ov:
            if ov.get("hide"):
                keep = {k: v for k, v in art.get(key, {}).items() if k in KEEP_FIELDS}
                art[key] = {**keep, "hidden": True, "source": "override"}
                continue
            if ov.get("img") and art.get(key, {}).get("override_src") != ov["img"]:
                if store(art, key, kind + "s", ov["img"], source="override", art_dir=art_dir):
                    art[key]["override_src"] = ov["img"]

        entry = art.get(key, {})
        if kind in ("track", "album"):
            has_img = bool(entry.get("img"))
            want_preview = kind == "track" and bool(it.get("preview")) and preview_due(entry, src.offline)
            if has_img and not want_preview:
                stats[kind][0] += 1
                continue
            uris = it.get("uris") or [it.get("uri")]
            # a recheck must ask Spotify again: the cached page is the one without a preview
            recheck = want_preview and bool(entry.get("no_preview"))
            cover, preview = None, None
            for e in entities(uris, fresh=recheck):
                if not cover and e.get("image"):
                    cover = e
                preview = preview or e.get("preview")
                if (cover or has_img) and (preview or not want_preview):
                    break
            ok = has_img
            if not ok and cover:
                ok = store(art, key, kind + "s", cover["image"], cover.get("color"), art_dir=art_dir)
            if not ok and uris and uris[0]:
                o = guard(src.oembed, "track", spotify_id(uris[0])) or {}
                ok = store(art, key, kind + "s", upsize(o.get("image"), ALBUM_640, "ab67616d0000b273"),
                           source="oembed", art_dir=art_dir)
            stats[kind][0 if ok else 1] += 1
            if not ok:
                log(f"  no cover: [{kind}] {it.get('name')} — {it.get('artist')}")
            if want_preview:
                entry = art.setdefault(key, {})
                if preview:
                    entry["preview"] = preview
                    entry.pop("no_preview", None)
                    entry.pop("preview_checked", None)
                    stats["preview"][0] += 1
                else:
                    entry["no_preview"] = True
                    if not src.offline:
                        entry["preview_checked"] = _today()
                    stats["preview"][1] += 1
                    log(f"  no preview: {it.get('name')} — {it.get('artist')}")
        else:  # artist
            if entry.get("img"):
                stats[kind][0] += 1
                continue
            # Exact name match first. Spotify localises names (ヨルシカ comes back
            # as "Yorushika"), so otherwise take the songs' lead artist: the
            # export's artist field is the lead, and it's listed first. It must
            # be the same artist on every song checked.
            aid, leads, checked = None, Counter(), 0
            for t in it.get("tracks") or []:
                if not t.get("uri"):
                    continue
                e = guard(src.embed, "track", spotify_id(t.get("uri"))) or {}
                arts = [a for a in e.get("artists") or [] if a.get("id")]
                if not arts:
                    continue
                checked += 1
                leads[arts[0]["id"]] += 1
                hit = next((a["id"] for a in arts if norm(a.get("name")) == norm(it.get("name"))), None)
                if hit:
                    aid = hit
                    break
            if not aid and leads:
                lead, n = leads.most_common(1)[0]
                if n == checked:
                    aid = lead
            ok = False
            if aid:
                o = guard(src.oembed, "artist", aid) or {}
                ok = store(art, key, "artists", upsize(o.get("image"), ARTIST_640, "ab6761610000e5eb"), art_dir=art_dir)
                if ok:
                    art[key]["spotify_id"] = aid
            stats[kind][0 if ok else 1] += 1
            if not ok:
                log(f"  no photo: [artist] {it.get('name')}")
    return stats


def album_info(catalog, art, src: Sources, log, guard=None, tick=None):
    """tracks_total + runtime_min for every album, from its Spotify embed page.
    Optional extra: any failure just leaves the album without them."""
    guard = guard or Guard(log)
    tick = tick or (lambda label: None)
    found = missing = 0
    for key, it in catalog.items():
        if it.get("kind") != "album":
            continue
        tick("Album lengths")
        entry = art.get(key, {})
        if entry.get("tracks_total"):
            found += 1
            continue
        sid = spotify_id(it.get("uri"))
        aid = guard(src.album_of, sid) if sid else None
        e = guard(src.embed, "album", aid) if aid else None
        if e and "tracks" not in e:  # cached by an older version, before track lists were kept
            e = guard(src.embed, "album", aid, fresh=True)
        tracks = (e or {}).get("tracks") or []
        # the album page must be this album: same title, or it lists our song
        if tracks and not (loose(e.get("name")) == loose(it.get("name"))
                           or it.get("uri") in {t.get("uri") for t in tracks}):
            log(f"  album mismatch: {it.get('name')} — Spotify says {e.get('name')}")
            tracks = []
        if not tracks:
            missing += 1
            continue
        entry = art.setdefault(key, {})
        entry["spotify_id"] = aid
        entry["tracks_total"] = len(tracks)
        durs = [t.get("duration") for t in tracks]
        if all(isinstance(d, (int, float)) and d > 0 for d in durs):
            entry["runtime_min"] = round(sum(durs) / 60000, 1)
        found += 1
    return {"album_info": [found, missing]}


def popularity(catalog, art, src, log=None, guard=None, tick=None):
    """Deezer rank for the songs build.py flagged (`pop`), and fan counts for
    their artists. Feeds the rarity scene; nothing here is required."""
    log = log or (lambda *_: None)
    guard = guard or Guard(log)
    tick = tick or (lambda label: None)
    found = missing = 0
    votes = {}  # our artist key -> Deezer artist ids seen on their songs
    tracks = [(k, it) for k, it in catalog.items() if it.get("kind") == "track" and it.get("pop")]
    for key, it in tracks:
        tick("Song popularity")
        entry = art.setdefault(key, {})
        if "dz_rank" not in entry:
            dur = None
            for uri in it.get("uris") or [it.get("uri")]:
                if uri:
                    dur = (guard(src.embed, "track", spotify_id(uri)) or {}).get("duration")
                if dur:
                    break
            info = guard(src.deezer_info, it["name"], it["artist"], dur)
            if info:
                entry["dz_rank"], entry["dz_artist"] = info["rank"], info["artist_id"]
                entry["dz_same_artist"] = info["same_artist"]
        if entry.get("dz_rank") is not None:
            found += 1
            ak = "ar:" + norm(it["artist"])
            votes.setdefault(ak, []).append(entry["dz_artist"])
        else:
            missing += 1
    fans = 0
    for ak in pop_artist_keys(catalog):
        tick("Artist popularity")
        ids = votes.get(ak)
        if not ids:
            continue
        entry = art.setdefault(ak, {})
        if entry.get("dz_fans") is None:
            f = guard(src.deezer_fans, Counter(ids).most_common(1)[0][0])
            if f is not None:
                entry["dz_fans"] = f
        if entry.get("dz_fans") is not None:
            fans += 1
    return {"pop_songs": [found, missing], "pop_artists": [fans, len(votes) - fans]}


def pop_artist_keys(catalog):
    return sorted({"ar:" + norm(it["artist"]) for it in catalog.values()
                   if it.get("kind") == "track" and it.get("pop") and it.get("artist")})


# ---------------------------------------------------------------- entry points

def save_art(path: Path, art):
    """Write artwork.json via a temp file, so a reader (the server) never sees
    half a file. Windows refuses the swap while someone has the file open,
    so retry briefly, then fall back to writing in place."""
    data = json.dumps(art, ensure_ascii=False, indent=0)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(data, encoding="utf-8")
    for _ in range(10):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.05)
    path.write_text(data, encoding="utf-8")
    tmp.unlink(missing_ok=True)


def update(out_dir, art_dir, overrides, progress=None, offline=False, *, refetch=(), log=None) -> dict:
    """Covers + previews + album lengths + popularity for <out_dir>/catalog.json.

    out_dir   folder with catalog.json; artwork.json and .fetch_cache/ live here
    art_dir   folder the images go into (served as /artwork/)
    overrides overrides.json path (may not exist)
    progress  optional callable(done: int, total: int, label: str), called once
              per catalog item / lookup (total is fixed for the run; label names
              the phase). It may raise to cancel: artwork.json is still saved.
    offline   use cached responses only
    refetch   catalog keys to look up again, ignoring their cached pages
    log       optional callable(str) for per-item notes (default: silent)

    artwork.json is saved every SAVE_EVERY seconds and always on the way out
    (including errors), so a rerun continues where this one stopped.
    Returns {"ok", "stopped", "counts", "requests", "items", "artwork"}:
    ok False + stopped = reason when the run ended early (too many network
    errors, rate limit); unexpected errors are raised after saving.
    """
    out_dir, art_dir, overrides = Path(out_dir), Path(art_dir), Path(overrides)
    log = log or (lambda *_: None)
    cat_path = out_dir / "catalog.json"
    if not cat_path.exists():
        raise FileNotFoundError(f"{cat_path} not found — build the stats first")
    catalog = json.loads(cat_path.read_text(encoding="utf-8"))
    art_path = out_dir / "artwork.json"
    try:
        art = json.loads(art_path.read_text(encoding="utf-8")) if art_path.exists() else {}
    except ValueError:
        art = {}  # unreadable: start over (the cache makes that cheap)
    if not isinstance(art, dict):
        art = {}
    try:
        ov = json.loads(overrides.read_text(encoding="utf-8")) if overrides.exists() else {}
    except ValueError:
        ov = {}
    refetch = list(refetch or ())
    for k in refetch:
        art.pop(k, None)
    migrate(art)
    art_dir.mkdir(parents=True, exist_ok=True)
    src = Sources(out_dir / ".fetch_cache", offline=offline,
                  refetch=[f"embed:track:{spotify_id(u)}" for k in refetch
                           for u in (catalog.get(k, {}).get("uris") or [catalog.get(k, {}).get("uri")]) if u])

    n_albums = sum(1 for it in catalog.values() if it.get("kind") == "album")
    n_pop = sum(1 for it in catalog.values() if it.get("kind") == "track" and it.get("pop"))
    total = len(catalog) + n_albums + n_pop + len(pop_artist_keys(catalog))
    done = 0
    last_save = time.monotonic()

    def tick(label):
        nonlocal done, last_save
        done += 1
        if time.monotonic() - last_save >= SAVE_EVERY:
            save_art(art_path, art)
            last_save = time.monotonic()
        if progress:
            progress(min(done, total), total, label)

    guard = Guard(log)
    counts, stopped = {}, None
    try:
        counts.update(run(catalog, art, src, ov, log, guard, tick, art_dir))
        counts.update(album_info(catalog, art, src, log, guard, tick))
        counts.update(popularity(catalog, art, src, log, guard, tick))
    except Stop as e:
        stopped = str(e) or "stopped"
    finally:
        save_art(art_path, art)
    if progress and not stopped:
        progress(total, total, "Done")
    return {"ok": stopped is None, "stopped": stopped, "counts": counts,
            "requests": src.calls, "items": len(catalog), "artwork": str(art_path)}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Covers, previews and popularity for a built catalog.json")
    ap.add_argument("--out", default=str(ROOT / "output"), help="folder with catalog.json")
    ap.add_argument("--art", default=str(ART_DIR), help="folder for the downloaded images")
    ap.add_argument("--overrides", default=str(OVERRIDES), help="manual fixes (overrides.json)")
    ap.add_argument("--offline", action="store_true", help="use cached responses only")
    ap.add_argument("--verbose", action="store_true", help="print names of items that failed")
    ap.add_argument("--refetch", nargs="*", default=[], help="catalog keys to look up again")
    args = ap.parse_args(argv)

    shown = {"label": None, "at": 0}

    def progress(done, total, label):
        if label != shown["label"] or done - shown["at"] >= 50 or done == total:
            print(f"  {label}: {done}/{total}", flush=True)
            shown.update(label=label, at=done)

    print("Resolving covers, previews, album lengths and popularity...", flush=True)
    try:
        res = update(args.out, args.art, args.overrides, progress, args.offline,
                     refetch=args.refetch, log=print if args.verbose else None)
    except FileNotFoundError as e:
        raise SystemExit(str(e))
    except KeyboardInterrupt:
        print("Interrupted. Progress saved — re-run to continue.")
        sys.exit(1)
    if res["stopped"]:
        print(f"Stopped early: {res['stopped']}. Progress saved — re-run to continue.")
        sys.exit(1)
    for k, (ok, miss) in res["counts"].items():
        print(f"  {k:11s} {ok:5d} found  {miss:4d} missing")
    print(f"Done. {res['requests']} network requests this run. Wrote {res['artwork']}")


if __name__ == "__main__":
    main()
