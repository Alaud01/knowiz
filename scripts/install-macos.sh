#!/bin/bash
# First install only. Supply the release tag and the SHA-256 for your Mac's DMG.
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }
[[ $(uname -s) == Darwin ]] || fail "Knowiz requires macOS."
[[ ${1:-} =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && ${2:-} =~ ^[0-9a-f]{64}$ ]] ||
  fail "Usage: bash install-macos.sh vX.Y.Z SHA256"
arch=$(uname -m)
if [[ $(sysctl -n hw.optional.arm64 2>/dev/null || true) == 1 ]]; then arch=arm64; fi
case "$arch" in
  arm64) ;;
  x86_64) arch=x64 ;;
  *) fail "Unsupported Mac architecture." ;;
esac

dest="$HOME/Applications/Knowiz.app"
for existing in "$dest" /Applications/Knowiz.app; do
  [[ ! -e "$existing" && ! -L "$existing" ]] || fail "Already installed at $existing. Use the DMG to update."
done
work=$(mktemp -d)
mount="$work/volume"
cleanup() {
  if [[ -d "$mount" ]]; then hdiutil detach "$mount" -quiet || return; fi
  rm -f "$work/Knowiz.dmg"
  rmdir "$work" 2>/dev/null || true
}
trap cleanup EXIT
url="https://github.com/Alaud01/knowiz/releases/download/$1/Knowiz-$arch.dmg"
curl --proto '=https' --proto-redir '=https' -fSL "$url" -o "$work/Knowiz.dmg"
(cd "$work" && printf '%s  Knowiz.dmg\n' "$2" | shasum -a 256 -c -)
hdiutil attach -readonly -nobrowse -quiet -mountpoint "$mount" "$work/Knowiz.dmg"
app="$mount/Knowiz.app"
[[ -d "$app" && ! -L "$app" ]] || fail "Missing Knowiz.app."
codesign --verify --deep --strict -R 'identifier "app.knowiz" and anchor apple generic' "$app"
spctl --assess --type execute "$app"
mkdir -p "$HOME/Applications"
ditto "$app" "$dest"
echo "Installed $dest"
