"""
Rewrapped — local server (127.0.0.1 only).

Most people start it through rewrapped.py (or start.bat / start.command / start.sh),
which picks a free port and opens the browser. Directly:

  python server.py                         # data/raw -> output/ on port 8642
  python server.py --raw fixtures/raw --out fixtures/output --art fixtures/media/artwork \
                   --overrides fixtures/overrides.json --config none --port 8643

Endpoints: GET /api/stats, /api/artwork, /api/catalog, /api/status;
POST /api/import (multipart field "file": the my_spotify_data.zip), /api/rebuild,
/api/override (artwork fixes from the review page).
"""

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import zipfile
from pathlib import Path

from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import ClientDisconnect

import fetch_artwork as fa

HERE = Path(__file__).resolve().parent
ROOT = Path(getattr(sys, "_MEIPASS", HERE))     # app files; inside the bundle when frozen
FRONTEND = ROOT / "frontend"

# Paths of the user's data. configure() sets them; these are the from-source defaults.
RAW = HERE / "data" / "raw"
OUT = HERE / "output"
ART = HERE / "data" / "artwork"
OVERRIDES = HERE / "data" / "overrides.json"
CONFIG: Path | None = HERE / "config.json"
OFFLINE = False   # covers/previews from the fetch cache only (tests, no network)
lock = threading.Lock()


def LOG(msg):   # the launcher's console; job stages are reported here and via /api/status
    print(msg, flush=True)


class SameOriginWrites:
    """Refuse state-changing requests sent by other websites (CSRF). Browsers always send
    Origin on cross-site POSTs; tools like curl send none and are allowed."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["method"] not in ("GET", "HEAD", "OPTIONS"):
            h = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
            origin, site = h.get("origin"), h.get("sec-fetch-site")
            if (origin is not None and origin != f"http://{h.get('host', '')}") or \
                    (site and site not in ("same-origin", "none")):
                await JSONResponse({"error": "cross_origin"}, status_code=403)(scope, receive, send)
                return
        await self.app(scope, receive, send)


app = FastAPI(title="Rewrapped", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(SameOriginWrites)
# Only answer to our own name: stops DNS-rebinding pages (Host: attacker.example) reading the data.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
class FreshStatic(StaticFiles):
    """The page's own files: browsers must check for a newer copy each time (a cheap 304
    when nothing changed), so an update never runs old and new scripts side by side."""
    def file_response(self, *args, **kwargs):
        resp = super().file_response(*args, **kwargs)
        resp.headers["Cache-Control"] = "no-cache"
        return resp


app.mount("/static", FreshStatic(directory=FRONTEND), name="static")


def configure(raw=None, out=None, art=None, overrides=None, config=None, offline=False):
    """Point the server at the user's folders. Call once, before serving."""
    global RAW, OUT, ART, OVERRIDES, CONFIG, OFFLINE
    OFFLINE = offline
    RAW = Path(raw) if raw else RAW
    OUT = Path(out) if out else OUT
    ART = Path(art) if art else ART
    CONFIG = Path(config) if config and Path(config).exists() else None
    OVERRIDES = Path(overrides) if overrides else ART.parent / "overrides.json"
    fa.ART_DIR, fa.OVERRIDES = ART, OVERRIDES
    for d in (RAW, OUT, ART):
        d.mkdir(parents=True, exist_ok=True)
    for left in RAW.parent.glob(".upload-*.zip"):      # from an import cut short last time
        left.unlink(missing_ok=True)
    for left in RAW.parent.glob(".import-*"):
        shutil.rmtree(left, ignore_errors=True)
    if not any(getattr(r, "path", None) == "/artwork" for r in app.routes):
        app.mount("/artwork", StaticFiles(directory=ART), name="artwork")


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


@app.get("/")
def index():
    return FileResponse(FRONTEND / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/review")
def review():
    return FileResponse(FRONTEND / "review.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/stats")
def stats():
    p = OUT / "stats.json"
    data = read_json(p, None) if p.exists() else None
    if not data:
        return JSONResponse({"error": "no_stats"}, status_code=404)
    return JSONResponse(data)


@app.get("/api/artwork")
def artwork():
    return JSONResponse(read_json(OUT / "artwork.json", {}))


@app.get("/api/catalog")
def catalog():
    return JSONResponse(read_json(OUT / "catalog.json", {}))


SPOTIFY_LINK = re.compile(r"open\.spotify\.com/(?:intl-[a-z]+/)?(track|album|artist)/([A-Za-z0-9]{22})")


@app.post("/api/override")
def override(payload: dict = Body(...)):
    """Fix one item's artwork from the review page.
    {key, link}  — a Spotify track/album/artist link, or a direct image URL
    {key, hide: true} — show the lettered placeholder instead
    {key, clear: true} — drop the fix and go back to automatic"""
    if JOB.busy():
        raise HTTPException(409, "Rewrapped is updating your stats right now. Try again when it's done.")
    key = payload.get("key")
    cat = read_json(OUT / "catalog.json", {})
    if key not in cat:
        raise HTTPException(400, "unknown key")
    kind = cat[key]["kind"] + "s"
    with lock:
        overrides = read_json(OVERRIDES, {})
        art = read_json(OUT / "artwork.json", {})
        if payload.get("clear"):
            overrides.pop(key, None)
            entry = art.pop(key, {})
            # keep the preview we already found; the next fetch run redoes the image
            keep = {k: v for k, v in entry.items() if k in fa.KEEP_FIELDS}
            if keep:
                art[key] = keep
        elif payload.get("hide"):
            overrides[key] = {"hide": True}
            art[key] = {"hidden": True, "source": "override"}
        else:
            link = (payload.get("link") or "").strip()
            img, color = None, None
            m = SPOTIFY_LINK.search(link)
            src = fa.Sources(OUT / ".fetch_cache")
            if m:
                ltype, sid = m.groups()
                if ltype == "artist":
                    img = fa.upsize(src.oembed("artist", sid).get("image"), fa.ARTIST_640, "ab6761610000e5eb")
                else:
                    e = src.embed(ltype, sid)
                    img, color = e.get("image"), e.get("color")
                    if not img:
                        img = fa.upsize(src.oembed(ltype, sid).get("image"), fa.ALBUM_640, "ab67616d0000b273")
            elif re.match(r"^https://\S+\.(jpe?g|png|webp)(\?\S*)?$", link, re.I):
                img = link
            if not img:
                raise HTTPException(400, "Paste a Spotify track, album or artist link (or an image URL).")
            keep = {k: v for k, v in (art.get(key) or {}).items() if k in fa.KEEP_FIELDS}
            art[key] = keep
            if not fa.store(art, key, kind, img, color, source="override", art_dir=ART):
                raise HTTPException(502, "Couldn't download that image.")
            art[key]["override_src"] = img
            overrides[key] = {"img": img}
        OVERRIDES.parent.mkdir(parents=True, exist_ok=True)
        OVERRIDES.write_text(json.dumps(overrides, ensure_ascii=False, indent=1), encoding="utf-8")
        (OUT / "artwork.json").write_text(json.dumps(art, ensure_ascii=False, indent=0), encoding="utf-8")
    return art.get(key, {})


# ---------------------------------------------------------------- import + rebuild jobs

HISTORY_FILE = re.compile(r"^Streaming_History_(Audio|Video)_[A-Za-z0-9_\-. ()]{1,80}\.json$")
ACCOUNT_FILE = re.compile(r"^(YourLibrary|SearchQueries|TasteProfile|Playlist\d{0,4}|Wrapped\d{4})\.json$")
BASIC_HISTORY = re.compile(r"^StreamingHistory(_music_|_podcast_)?\d*\.json$")
MAX_UPLOAD = 4 << 30          # bytes; a big export zip is ~100-300 MB
MAX_ENTRIES = 20_000          # zip members looked at
MAX_FILE = 1 << 30            # uncompressed bytes per extracted file (real ones are ~10-20 MB)
MAX_TOTAL = 8 << 30           # uncompressed bytes extracted in all
BUSY = ("importing", "building", "artwork")


class ImportProblem(Exception):
    """A problem with the user's file, worded for them."""


class Job:
    """One background job at a time: import -> build -> artwork, or rebuild -> artwork."""

    def __init__(self):
        self.mx = threading.Lock()
        self.state = None        # None | importing | building | artwork | error
        self.progress = None     # {done, total, label}
        self.message = ""

    def busy(self):
        return self.state in BUSY

    def claim(self, state, label=""):
        with self.mx:
            if self.busy():
                return False
            self.state, self.message = state, ""
            self.progress = {"done": 0, "total": 0, "label": label}
            return True

    def set(self, state="same", progress=None, message=None):
        with self.mx:
            if state != "same":
                self.state = state
            self.progress = progress
            if message is not None:
                self.message = message

    def snapshot(self):
        with self.mx:
            return self.state, (dict(self.progress) if self.progress else None), self.message


JOB = Job()


def history_files(raw: Path):
    return [p for p in raw.glob("**/Streaming_History_*.json")
            if "_Audio_" in p.name or "_Video_" in p.name] if raw.exists() else []


def _arrived(p: Path) -> float:
    st = p.stat()
    return max(st.st_mtime, st.st_ctime)   # ctime: when the file landed here (copy keeps mtime)


def needs_rebuild() -> bool:
    """True when the export (or config.json) is newer than the last build."""
    files = history_files(RAW)
    if not files:
        return False
    stats_p = OUT / "stats.json"
    if not stats_p.exists():
        return True
    built = stats_p.stat().st_mtime
    newest = max(_arrived(p) for p in files)
    if CONFIG and CONFIG.exists():
        newest = max(newest, CONFIG.stat().st_mtime)
    return newest > built


def needs_artwork() -> bool:
    return (OUT / "stats.json").exists() and not (OUT / "artwork.json").exists()


def status_payload():
    state, progress, message = JOB.snapshot()
    if state not in BUSY and state != "error":
        state = "ready" if (OUT / "stats.json").exists() else "empty"
    return {"state": state, "progress": progress, "message": message,
            "has_export": bool(history_files(RAW)), "can_quit": ON_QUIT is not None}


# Set by the launcher: stops the server. The packaged Mac app has no window to close,
# so the page offers a Stop button that calls /api/quit.
ON_QUIT = None


def _copy_member(zf, info, dest: Path, budget: list):
    """Extract one member by reading it, counting real bytes (headers can lie)."""
    with zf.open(info) as src, open(dest, "wb") as out:
        n = 0
        while True:
            chunk = src.read(1 << 20)
            if not chunk:
                break
            n += len(chunk)
            budget[0] -= len(chunk)
            if n > MAX_FILE or budget[0] < 0:
                raise ImportProblem("That zip unpacks to far more data than a Spotify export. "
                                    "Is it the right file?")
            out.write(chunk)


def extract_export(zip_path: Path, raw: Path) -> dict:
    """Copy only the streaming-history and account JSON files out of the zip into raw/.
    Member paths are never used as paths (only a vetted base name), so nothing can land
    outside raw/ (zip-slip)."""
    try:
        zf = zipfile.ZipFile(zip_path)
    except (zipfile.BadZipFile, OSError):
        raise ImportProblem("That file isn't a zip we can open. Drop the my_spotify_data.zip "
                            "file from Spotify's email, without unzipping it first.")
    staging = Path(tempfile.mkdtemp(prefix=".import-", dir=raw.parent))
    found = {"history": 0, "account": 0}
    basic = False
    budget = [MAX_TOTAL]
    try:
        with zf:
            infos = zf.infolist()
            if len(infos) > MAX_ENTRIES:
                raise ImportProblem("That zip holds far more files than a Spotify export.")
            for info in infos:
                if info.is_dir():
                    continue
                name = info.filename.replace("\\", "/").rsplit("/", 1)[-1]
                if HISTORY_FILE.match(name):
                    kind = "history"
                elif ACCOUNT_FILE.match(name):
                    kind = "account"
                else:
                    basic = basic or bool(BASIC_HISTORY.match(name))
                    continue
                if info.flag_bits & 0x1:
                    raise ImportProblem("That zip is password-protected. Use the file exactly as "
                                        "Spotify sent it.")
                if info.file_size > MAX_FILE:
                    raise ImportProblem("A file in that zip is far bigger than a Spotify export file.")
                sub = staging / ("extended" if kind == "history" else "account")
                sub.mkdir(exist_ok=True)
                _copy_member(zf, info, sub / name, budget)
                found[kind] += 1
        if not found["history"]:
            if not found["account"] and basic:
                raise ImportProblem("This is Spotify's basic account data, which only covers the "
                                    "last year. Rewrapped needs \u201cExtended streaming history\u201d: "
                                    "request that one on the same Spotify page.")
            if not found["account"]:
                raise ImportProblem("No Spotify streaming history in that zip. Look for files named "
                                    "Streaming_History_Audio_\u2026.json inside my_spotify_data.zip.")
            if not history_files(raw):
                raise ImportProblem("This zip has your account data but not your listening history. "
                                    "Request \u201cExtended streaming history\u201d from Spotify and drop "
                                    "that zip here.")
        # move into place (a newer export simply overwrites files of the same name;
        # build.py drops streams that appear in two files)
        for sub in ("extended", "account"):
            if (staging / sub).exists():
                (raw / sub).mkdir(parents=True, exist_ok=True)
                for f in (staging / sub).iterdir():
                    os.replace(f, raw / sub / f.name)
        return found
    except zipfile.BadZipFile:
        raise ImportProblem("That zip looks damaged. Download it again from Spotify's email.")
    finally:
        for f in staging.glob("*/*"):
            f.unlink(missing_ok=True)
        for d in sorted(staging.glob("*"), reverse=True):
            d.rmdir()
        staging.rmdir()


def _run_job(kind: str, zip_path: Path | None = None, delete_zip=False):
    try:
        if kind == "import":
            JOB.set("importing", {"done": 0, "total": 0, "label": "Unpacking your export"})
            found = extract_export(zip_path, RAW)
            if delete_zip:      # our temp copy of the upload; the export now lives in raw/
                Path(zip_path).unlink(missing_ok=True)
            LOG(f"  Imported {found['history']} streaming history file(s).")
        if kind in ("import", "rebuild"):
            JOB.set("building", {"done": 0, "total": 0, "label": "Crunching your listening history"})
            LOG("  Building your stats...")
            import build
            build.run(RAW, OUT, CONFIG)
        JOB.set("artwork", {"done": 0, "total": 0, "label": "Finding covers and previews"})
        LOG("  Looking up covers and previews (the first time takes a while)...")

        def progress(done, total, label=""):
            JOB.set(progress={"done": int(done), "total": int(total),
                              "label": label or "Finding covers and previews"})

        note, stopped = "", None
        try:
            res = fa.update(OUT, ART, OVERRIDES, progress=progress, offline=OFFLINE) or {}
            if res.get("ok") is False:
                stopped = res.get("stopped") or "stopped early"
        except Exception as e:   # covers are a bonus: the stats are ready either way
            stopped = f"{type(e).__name__}: {e}"
        if stopped:
            note = ("Your stats are ready, but some covers and previews couldn't be fetched "
                    "this time. Use Rebuild later to try again.")
            LOG(f"  Covers stopped early ({stopped}). Your stats are ready anyway.")
        JOB.set(None, None, note)
        LOG("  All done. Your stats are ready.")
    except ImportProblem as e:
        JOB.set("error", None, str(e))
        LOG(f"  Import failed: {e}")
    except FileNotFoundError as e:
        JOB.set("error", None, str(e) or "No Spotify streaming history found.")
        LOG(f"  Build failed: {e}")
    except Exception as e:
        JOB.set("error", None, f"Something went wrong while building your stats: {e}")
        LOG(f"  Build failed: {type(e).__name__}: {e}")
    finally:
        if delete_zip and zip_path:
            Path(zip_path).unlink(missing_ok=True)


def start_job(kind: str, zip_path: Path | None = None, delete_zip=False, claimed=False) -> bool:
    """kind: "import" (needs zip_path), "rebuild" or "artwork". False if a job is running."""
    if not claimed and not JOB.claim({"import": "importing", "artwork": "artwork"}.get(kind, "building")):
        return False
    threading.Thread(target=_run_job, args=(kind, zip_path, delete_zip),
                     daemon=True, name="rewrapped-job").start()
    return True


async def _receive_zip(request: Request, out) -> int:
    """Write the uploaded zip to `out` as it arrives (never all in memory). Takes a multipart
    form (field "file") or the raw zip as the request body."""
    ctype = request.headers.get("content-type", "")
    total = 0

    def count(n):
        nonlocal total
        total += n
        if total > MAX_UPLOAD:
            raise ImportProblem("That file is too big to be a Spotify export.")

    if not ctype.startswith("multipart/form-data"):
        async for chunk in request.stream():
            count(len(chunk))
            out.write(chunk)
        return total
    m = re.search(r'boundary="?([^";]+)"?', ctype)
    if not m:
        raise ImportProblem("The upload was garbled. Please try again.")
    delim = b"\r\n--" + m.group(1).encode("latin-1")
    keep = len(delim) + 4
    buf, state, writing, got = b"\r\n", "preamble", False, 0
    async for chunk in request.stream():
        count(len(chunk))
        buf += chunk
        while True:
            if state in ("preamble", "body"):
                i = buf.find(delim)
                if i < 0:
                    if len(buf) > keep:
                        if writing:
                            out.write(buf[:-keep])
                            got += len(buf) - keep
                        buf = buf[-keep:]
                    break
                if writing:
                    out.write(buf[:i])
                    got += i
                    writing = False
                buf, state = buf[i + len(delim):], "after"
            if state == "after":
                if len(buf) < 2:
                    break
                if buf[:2] == b"--":
                    state = "done"
                    break
                buf, state = buf[2:], "headers"
            if state == "headers":
                i = buf.find(b"\r\n\r\n")
                if i < 0:
                    if len(buf) > 16384:
                        raise ImportProblem("The upload was garbled. Please try again.")
                    break
                head = buf[:i].decode("utf-8", "replace")
                buf, state = buf[i + 4:], "body"
                writing = bool(re.search(r'name="file"', head)) and "filename=" in head and not got
            if state == "done":
                break
        if state == "done":
            break
    if state != "done" or not got:
        raise ImportProblem("The upload didn't arrive complete. Please try again.")
    return got


def _needs_header(request: Request):
    # A custom header can't be sent cross-site without CORS approval (which we never give).
    if request.headers.get("x-rewrapped") != "1":
        raise HTTPException(403, "Missing X-Rewrapped header")


@app.get("/api/status")
def status():
    return JSONResponse(status_payload(), headers={"Cache-Control": "no-store"})


@app.post("/api/import")
async def import_export(request: Request):
    _needs_header(request)
    if not JOB.claim("importing", "Uploading your export"):
        return JSONResponse({"error": "busy", "message": "Already working on it. Hang on."}, status_code=409)
    tmp = None
    try:
        RAW.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".upload-", suffix=".zip", dir=RAW.parent)
        with os.fdopen(fd, "wb") as f:
            await _receive_zip(request, f)
    except (ImportProblem, ClientDisconnect, OSError) as e:
        if tmp:
            Path(tmp).unlink(missing_ok=True)
        msg = str(e) if isinstance(e, ImportProblem) else "The upload was interrupted. Please try again."
        JOB.set(None, None, "")
        return JSONResponse({"error": "bad_upload", "message": msg}, status_code=400)
    start_job("import", Path(tmp), delete_zip=True, claimed=True)
    return JSONResponse({"ok": True}, status_code=202)


@app.post("/api/rebuild")
def rebuild(request: Request):
    _needs_header(request)
    if not history_files(RAW):
        return JSONResponse({"error": "no_export",
                             "message": "No Spotify export found yet. Import your zip first."}, status_code=400)
    if not start_job("rebuild"):
        return JSONResponse({"error": "busy", "message": "Already working on it. Hang on."}, status_code=409)
    return JSONResponse({"ok": True}, status_code=202)


@app.post("/api/quit")
def quit_app(request: Request):
    _needs_header(request)
    if ON_QUIT is None:
        return JSONResponse({"error": "not_supported"}, status_code=400)
    threading.Timer(0.3, ON_QUIT).start()   # answer first, then stop
    return JSONResponse({"ok": True})


def main(argv=None):
    import uvicorn
    ap = argparse.ArgumentParser(description="Rewrapped server (for development; most people run rewrapped.py)")
    ap.add_argument("--raw", default=str(HERE / "data" / "raw"))
    ap.add_argument("--out", default=str(HERE / "output"))
    ap.add_argument("--art", default=str(HERE / "data" / "artwork"))
    ap.add_argument("--overrides", default=str(HERE / "data" / "overrides.json"))
    ap.add_argument("--config", default=str(HERE / "config.json"), help='path, or "none"')
    ap.add_argument("--port", type=int, default=8642)
    ap.add_argument("--offline", action="store_true", help="covers from the fetch cache only")
    args = ap.parse_args(argv)
    configure(args.raw, args.out, args.art, args.overrides,
              None if args.config.lower() == "none" else args.config, offline=args.offline)
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
