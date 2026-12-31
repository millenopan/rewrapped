#!/bin/bash
# macOS: double-click to start Rewrapped (Terminal opens; keep it open while you use it).
# If macOS says it can't be opened: right-click it, choose Open, then Open again.
cd "$(dirname "$0")" || exit 1
/bin/bash ./start.sh "$@"
status=$?
if [ $status -ne 0 ]; then
  echo
  read -r -p "Press Return to close this window. " _
fi
exit $status
