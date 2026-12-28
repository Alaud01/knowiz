#!/bin/bash
# Mounts a Mac disk image, checks the app's signature seal, then starts it with a throwaway profile
# and waits for its window. Run it on a Mac with the same chip as the build.
#   bash scripts/smoke-macos.sh release/Knowiz-arm64.dmg
set -euo pipefail
work=$(mktemp -d)
pid=
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  hdiutil detach "$work/volume" -quiet -force 2>/dev/null || true
  rm -rf "$work/profile" "$work/log"
  rmdir "$work/volume" "$work" 2>/dev/null || true
}
trap cleanup EXIT
mkdir "$work/volume"
hdiutil attach -readonly -nobrowse -quiet -mountpoint "$work/volume" "$1"
# A broken seal makes macOS call a downloaded app damaged, with no way to open it.
codesign --verify --deep --strict "$work/volume/Knowiz.app"
"$work/volume/Knowiz.app/Contents/MacOS/Knowiz" --user-data-dir="$work/profile" --remote-debugging-port=0 >"$work/log" 2>&1 &
pid=$!
for _ in $(seq 60); do
  port=$(sed -nE 's|.*DevTools listening on ws://127\.0\.0\.1:([0-9]+)/.*|\1|p' "$work/log")
  if [[ -n "$port" ]] && curl -fs "http://127.0.0.1:$port/json" | grep -q 'app://knowiz/'; then
    echo "ok: $1 is sealed and opens"
    exit 0
  fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 1
done
cat "$work/log" >&2
echo "smoke test failed: $1 did not open its window" >&2
exit 1
