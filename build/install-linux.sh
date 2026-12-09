#!/usr/bin/env bash
# Builds Insomnia for this Linux machine and installs it for you in ~/.local/lib/insomnia, with an
# app-menu entry, then starts it. On its first start Insomnia sets up the Claude Code / Codex hooks
# of the tools it finds and starts itself at sign-in, as on Windows. Safe to re-run to update.
#   bash build/install-linux.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
command -v node >/dev/null || { echo "Install Node.js 18 or newer first (sudo apt install nodejs npm)." >&2; exit 1; }

cd "$root"
npm ci
npx electron-builder --linux dir
out="$(ls -d dist/linux*-unpacked | head -1)" # linux-unpacked, or linux-arm64-unpacked on a Pi

# A fixed place: the hooks Insomnia writes into ~/.claude/settings.json point at this program.
dest=~/.local/lib/insomnia
pkill -x insomnia-awake && sleep 1 || true
rm -rf "$dest"
mkdir -p "$(dirname "$dest")"
cp -r "$out" "$dest"

# Most distros block Electron's default sandbox, so it falls back to chrome-sandbox, which must be setuid root.
if [ "$(stat -c %u "$dest/chrome-sandbox")" != 0 ]; then
  echo "Electron's sandbox helper needs root ownership, so sudo may ask for your password."
  sudo chown root:root "$dest/chrome-sandbox" && sudo chmod 4755 "$dest/chrome-sandbox" \
    || echo "warning: couldn't set up chrome-sandbox; Insomnia may not start." >&2
fi

apps=~/.local/share/applications
mkdir -p "$apps"
cat > "$apps/insomnia-awake.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Insomnia
Comment=Keep your computer awake while coding agents work
Exec="$dest/insomnia-awake"
Icon=$dest/resources/app.asar.unpacked/assets/icon.png
Categories=Utility;
EOF
command -v update-desktop-database >/dev/null && update-desktop-database "$apps" || true

setsid "$dest/insomnia-awake" >/dev/null 2>&1 < /dev/null &
echo "Done. Insomnia is running (look for it in the notification area) and in your app menu."
