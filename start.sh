#!/usr/bin/env bash
# Rewrapped: set up (first run only) and start. macOS users can double-click start.command.
cd "$(dirname "$0")" || exit 1
VPY=".venv/bin/python"

fail() {
  echo
  echo "  Something went wrong above. If it mentions the internet, check your"
  echo "  connection and try again. Otherwise see Troubleshooting in README.md."
  exit 1
}

new_enough() { "$1" -c 'import sys; sys.exit(sys.version_info < (3, 11))' >/dev/null 2>&1; }

install() {
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$VPY" -r requirements.txt || fail
  else
    "$VPY" -m pip install --disable-pip-version-check -q -r requirements.txt || fail
  fi
}

if [ -x "$VPY" ] && "$VPY" -c 'import fastapi, uvicorn, pandas, pykakasi' >/dev/null 2>&1; then
  :   # already set up
elif [ -x "$VPY" ]; then
  echo "Finishing setup..."
  install
else
  echo
  echo "  Setting up Rewrapped for the first time. This takes a minute or two..."
  echo
  if command -v uv >/dev/null 2>&1; then
    uv venv .venv --python 3.12 || fail
  else
    PY=""
    for c in python3.13 python3.12 python3.11 python3 python; do
      if command -v "$c" >/dev/null 2>&1 && new_enough "$c"; then PY="$c"; break; fi
    done
    if [ -z "$PY" ]; then
      echo "  Rewrapped needs Python 3.11 or newer, and it isn't installed yet."
      echo
      echo "  1. Get it from https://www.python.org/downloads/"
      echo "  2. Then run this again."
      if [ "$(uname)" = "Darwin" ]; then open "https://www.python.org/downloads/"; fi
      exit 1
    fi
    "$PY" -m venv .venv || {
      echo "  Couldn't create a Python environment. On Debian/Ubuntu: sudo apt install python3-venv"
      fail
    }
  fi
  install
fi

exec "$VPY" rewrapped.py "$@"
