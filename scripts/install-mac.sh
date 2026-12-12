#!/bin/sh
# Installs the latest Rig into /Applications and opens it.
#
#   curl -fsSL https://raw.githubusercontent.com/github-bishwajeet/rigcode/main/scripts/install-mac.sh | sh
#
# Browsers mark downloads as quarantined, which makes macOS say it "could not verify" Rig until the
# app is notarized. Files fetched with curl aren't quarantined, so Rig installed this way opens
# straight away. Set RIG_INSTALL_DIR to install somewhere else, RIG_NO_OPEN=1 to skip opening.
set -eu

URL="https://github.com/github-bishwajeet/rigcode/releases/latest/download/Rig-macOS-arm64.dmg"
DIR="${RIG_INSTALL_DIR:-/Applications}"
APP="$DIR/Rig.app"

if [ "$(uname -s)" != Darwin ]; then
  echo "Rig is a Mac app. This installer only runs on macOS." >&2
  exit 1
fi
if [ "$(uname -m)" != arm64 ]; then
  echo "Rig needs an Apple Silicon Mac (M1 or newer)." >&2
  exit 1
fi

tmp="$(mktemp -d)"
cleanup() {
  hdiutil detach -quiet "$tmp/mnt" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "Downloading Rig…"
curl -fL --progress-bar "$URL" -o "$tmp/Rig.dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$tmp/mnt" "$tmp/Rig.dmg"
if [ ! -d "$tmp/mnt/Rig.app" ]; then
  echo "The download doesn't contain Rig.app. Try again, or download it from GitHub." >&2
  exit 1
fi

if [ -z "${RIG_INSTALL_DIR:-}" ] && pgrep -xq Rig; then
  echo "Quitting the running copy of Rig…"
  osascript -e 'quit app "Rig"' >/dev/null 2>&1 || true
  sleep 2
fi

echo "Installing to $APP"
mkdir -p "$DIR"
if [ -w "$DIR" ]; then
  rm -rf "$APP"
  ditto "$tmp/mnt/Rig.app" "$APP"
else
  echo "$DIR needs your password to write to."
  sudo rm -rf "$APP"
  sudo ditto "$tmp/mnt/Rig.app" "$APP"
fi
# In case the app was copied from a quarantined download before.
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

if [ -d "$DIR/Loom.app" ]; then
  echo "Note: Loom.app is the old name of Rig. Your data moves over when Rig opens; you can delete Loom."
fi

echo "Rig is installed."
if [ -z "${RIG_NO_OPEN:-}" ]; then open "$APP"; fi
