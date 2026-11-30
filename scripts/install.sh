#!/bin/zsh
# Installs Agent Board as a background service (starts at login) and the `board` command. macOS only.
set -e
cd "${0:A:h:h}"
NODE="$(command -v node)" || { echo "Node 22+ is required"; exit 1; }
npm ci --silent
npm run build --silent
command -v swiftc >/dev/null && swiftc -O native/pick-folder.swift -o bin/pick-folder || echo "(swiftc not found: folder picker falls back to AppleScript)"
mkdir -p data "$HOME/.local/bin"
ln -sf "$PWD/bin/board" "$HOME/.local/bin/board"
LABEL="dev.agentboard"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
sed -e "s|@NODE@|$NODE|g" -e "s|@DIR@|$PWD|g" -e "s|@PATH@|$HOME/.local/bin:${NODE:h}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin|g" \
  -e "s|@NOTES@|${AGENT_BOARD_NOTES:-$HOME/Library/Application Support/AgentBoard/data/notes}|g" launchd/agentboard.plist.template > "$PLIST"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Agent Board installed: http://localhost:4545"
