"""
Rewrapped launcher: start the local server and open the browser.

  python rewrapped.py                    # the usual way (start.bat / start.command / start.sh run this)
  python rewrapped.py my_spotify_data.zip   # import an export, then open
  python rewrapped.py --no-browser --port 8700 --home <folder>

Your data lives next to this file (data/, output/, config.json) when run from source,
and in your user folder when run as the packaged app:
  Windows  %LOCALAPPDATA%\\Rewrapped      macOS  ~/Library/Application Support/Rewrapped
  Linux    ~/.local/share/rewrapped
Set REWRAPPED_HOME (or pass --home) to use another folder.
"""

import os
import sys

if sys.version_info < (3, 11):
    sys.exit("Rewrapped needs Python 3.11 or newer. Get it from https://www.python.org/downloads/")

import argparse
import socket
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

FIRST_PORT = 8642
FROZEN = getattr(sys, "frozen", False)


def default_home() -> Path:
    if os.environ.get("REWRAPPED_HOME"):
        return Path(os.environ["REWRAPPED_HOME"]).expanduser()
    if not FROZEN:
        return Path(__file__).resolve().parent
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "Rewrapped"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Rewrapped"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "rewrapped"


def bind_free_port(start: int, tries: int = 60) -> socket.socket:
    """Bind the first free port from `start` up and keep the socket, so nothing can grab it
    between the check and the server starting."""
    for port in range(start, start + tries):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):          # Windows: no port sharing
            s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", port))
            s.listen(128)
            return s
        except OSError:
            s.close()
    raise SystemExit(f"No free port between {start} and {start + tries - 1}. "
                     "Close some programs and try again.")


def open_when_ready(url: str, server, open_browser: bool):
    """Wait until the server answers, then open the browser once."""
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))   # never via a proxy
    deadline = time.time() + 60
    while time.time() < deadline and not server.should_exit:
        try:
            with direct.open(url + "api/status", timeout=2) as r:
                if r.status == 200:
                    break
        except Exception:
            time.sleep(0.25)
    else:
        return
    print(f"\n  Rewrapped is running at {url}")
    print("  Keep this window open while you use it. Close it (or press Ctrl+C) to stop.\n", flush=True)
    if open_browser:
        webbrowser.open(url)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Start Rewrapped and open it in your browser.")
    ap.add_argument("zip", nargs="?", help="a my_spotify_data.zip to import first (optional)")
    ap.add_argument("--home", help="folder for your data (default: see above)")
    ap.add_argument("--port", type=int, default=FIRST_PORT, help="first port to try")
    ap.add_argument("--no-browser", action="store_true", help="don't open the browser")
    ap.add_argument("--offline", action="store_true", help="don't look up covers online (cache only)")
    args = ap.parse_args(argv)

    # The packaged app may have no console at all: send output to a log in the data folder.
    home = Path(args.home).expanduser() if args.home else default_home()
    home.mkdir(parents=True, exist_ok=True)
    if sys.stdout is None or sys.stderr is None:
        log = open(home / "rewrapped.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stdout or log
        sys.stderr = sys.stderr or log
    for stream in (sys.stdout, sys.stderr):     # never crash printing a song title
        try:
            stream.reconfigure(errors="backslashreplace")
        except (AttributeError, ValueError):
            pass

    print("\n  Rewrapped: starting up...", flush=True)
    import uvicorn
    import server

    server.configure(raw=home / "data" / "raw", out=home / "output", art=home / "data" / "artwork",
                     overrides=home / "data" / "overrides.json", config=home / "config.json",
                     offline=args.offline)

    if args.zip:
        z = Path(args.zip).expanduser()
        if not z.is_file():
            raise SystemExit(f"Can't find {z}")
        print(f"  Importing {z.name}. Progress shows in your browser.")
        server.start_job("import", z)
    elif server.needs_rebuild():
        print("  Found a new Spotify export: updating your stats. Progress shows in your browser.")
        server.start_job("rebuild")
    elif server.needs_artwork():
        print("  Looking up covers and previews. Progress shows in your browser.")
        server.start_job("artwork")
    elif not server.history_files(server.RAW):
        print("  No Spotify export yet: the page will show you how to get one.")

    sock = bind_free_port(args.port)
    port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}/"
    config = uvicorn.Config(server.app, log_level="warning", access_log=False,
                            log_config=None if FROZEN else uvicorn.config.LOGGING_CONFIG)
    srv = uvicorn.Server(config)
    server.ON_QUIT = lambda: setattr(srv, "should_exit", True)
    threading.Thread(target=open_when_ready, args=(url, srv, not args.no_browser), daemon=True).start()
    try:
        srv.run(sockets=[sock])
    except KeyboardInterrupt:
        pass
    print("  Rewrapped stopped.")


if __name__ == "__main__":
    main()
