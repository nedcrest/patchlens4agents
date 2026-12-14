#!/usr/bin/env bash
# Screenshots of the real VS Code for the guide, on an invisible screen.
#
# VS Code runs on Xvfb display :99, with its own profile and extensions folder
# under $SHOTS_HOME — nothing appears on the real screen and the user's own
# settings and extensions are never touched. xdotool drives it, ffmpeg takes
# the pictures.
#
#   tools/shots/vscode.sh start <folder>    Xvfb + VS Code with PatchLens installed, <folder> open
#   tools/shots/vscode.sh keys <keys…>      xdotool key, e.g. ctrl+shift+p
#   tools/shots/vscode.sh type "<text>"     xdotool type
#   tools/shots/vscode.sh click <x> <y>     a left click at screen pixels
#   tools/shots/vscode.sh shot <file.png> [WxH+X+Y]   the screen, or a crop of it
#   tools/shots/vscode.sh stop              VS Code and Xvfb down
#
# Gentle on the machine: everything runs under nice. Git blame is off: the
# status bar would show the demo commits' author — a real name — in the shots.

set -euo pipefail
DISPLAY_NO="${SHOTS_DISPLAY:-:99}"
SIZE="${SHOTS_SIZE:-1680x1050}"
SHOTS_HOME="${SHOTS_HOME:-${TMPDIR:-/tmp}/patchlens-shots}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
export DISPLAY="$DISPLAY_NO"

cmd="${1:-}"; shift || true
case "$cmd" in
  start)
    folder="${1:?folder to open}"
    mkdir -p "$SHOTS_HOME/user/User" "$SHOTS_HOME/ext"
    # A quiet window: no welcome page, no tips, no telemetry, a fixed theme and size.
    cat > "$SHOTS_HOME/user/User/settings.json" <<'JSON'
{
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "workbench.colorTheme": "Default Dark Modern",
  "window.restoreWindows": "none",
  "window.titleBarStyle": "custom",
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoUpdate": false,
  "extensions.ignoreRecommendations": true,
  "security.workspace.trust.enabled": false,
  "git.openRepositoryInParentFolders": "never",
  "editor.minimap.enabled": false,
  "chat.commandCenter.enabled": false,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "git.blame.statusBarItem.enabled": false,
  "git.blame.editorDecoration.enabled": false,
  "scm.diffDecorations": "none",
  "git.decorations.enabled": false
}
JSON
    nice -n 15 Xvfb "$DISPLAY_NO" -screen 0 "${SIZE}x24" -nolisten tcp >/dev/null 2>&1 &
    echo $! > "$SHOTS_HOME/xvfb.pid"
    sleep 1
    code --user-data-dir "$SHOTS_HOME/user" --extensions-dir "$SHOTS_HOME/ext" \
      --install-extension "$(ls "$REPO"/patchlens4agents-*.vsix | sort -V | tail -1)" --force >/dev/null 2>&1
    nice -n 15 code --user-data-dir "$SHOTS_HOME/user" --extensions-dir "$SHOTS_HOME/ext" \
      --disable-gpu --password-store=basic --disable-workspace-trust --new-window "$folder" >/dev/null 2>&1 &
    sleep 8
    # Fill the screen.
    wid="$(xdotool search --onlyvisible --class code | head -1 || true)"
    [ -n "$wid" ] && xdotool windowmove "$wid" 0 0 windowsize "$wid" "${SIZE%x*}" "${SIZE#*x}"
    echo "VS Code on $DISPLAY_NO (profile $SHOTS_HOME)"
    ;;
  keys)  xdotool key --delay 80 "$@" ;;
  type)  xdotool type --delay 20 "$1" ;;
  click) xdotool mousemove "$1" "$2" click 1 ;;
  shot)
    out="${1:?file.png}"; crop="${2:-}"
    mkdir -p "$(dirname "$out")"
    if [ -n "$crop" ]; then
      w="${crop%%x*}"; rest="${crop#*x}"; h="${rest%%+*}"; xy="${rest#*+}"; x="${xy%%+*}"; y="${xy#*+}"
      nice -n 15 ffmpeg -loglevel error -y -f x11grab -video_size "$SIZE" -i "$DISPLAY_NO" -frames:v 1 \
        -vf "crop=$w:$h:$x:$y" "$out"
    else
      nice -n 15 ffmpeg -loglevel error -y -f x11grab -video_size "$SIZE" -i "$DISPLAY_NO" -frames:v 1 "$out"
    fi
    echo "$out"
    ;;
  stop)
    pkill -f -- "--user-data-dir $SHOTS_HOME/user" 2>/dev/null || true
    [ -f "$SHOTS_HOME/xvfb.pid" ] && kill "$(cat "$SHOTS_HOME/xvfb.pid")" 2>/dev/null || true
    rm -f "$SHOTS_HOME/xvfb.pid"
    ;;
  *) sed -n '2,16p' "$0"; exit 2 ;;
esac
