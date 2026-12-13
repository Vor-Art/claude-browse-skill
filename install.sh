#!/usr/bin/env bash
# Install the browse skill: check requirements, link the CLI into ~/.local/bin.
set -u
DIR=$(cd "$(dirname "$0")" && pwd)
ok=1
say() { printf '%s\n' "$*"; }

if [ "$DIR" != "$HOME/.claude/skills/browse" ]; then
  say "note: the skill is in $DIR; Claude Code looks for skills in ~/.claude/skills/<name>, and SKILL.md refers to"
  say "      ~/.claude/skills/browse. Move or clone it there (or symlink: ln -s \"$DIR\" ~/.claude/skills/browse)."
fi

if ! command -v node >/dev/null; then say "MISSING: Node.js 20 or newer (https://nodejs.org)"; ok=0
else
  v=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$v" -lt 20 ]; then say "MISSING: Node.js 20 or newer (found $(node -v))"; ok=0; else say "ok   node $(node -v)"; fi
fi

CH=${BROWSE_CHROME:-google-chrome}
if command -v "$CH" >/dev/null; then say "ok   chrome: $CH"
else
  found=
  for c in google-chrome-stable chromium chromium-browser; do
    if command -v "$c" >/dev/null; then found=$c; say "note: $CH not found, but $c is: add  export BROWSE_CHROME=$c  to your shell profile"; break; fi
  done
  [ -n "$found" ] || { say "MISSING: Google Chrome or Chromium"; ok=0; }
fi

for t in wmctrl xprop; do
  command -v $t >/dev/null && say "ok   $t" || say "optional: $t not found (X11 focus handling and workspace placement are off without it)"
done

chmod +x "$DIR/browse.mjs" "$DIR/test/run.sh" "$DIR"/sites/*.sh 2>/dev/null
mkdir -p "$HOME/.local/bin"
ln -sf "$DIR/browse.mjs" "$HOME/.local/bin/browse"
say "ok   linked ~/.local/bin/browse -> $DIR/browse.mjs"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) say "note: ~/.local/bin is not in PATH: add  export PATH=\"\$HOME/.local/bin:\$PATH\"  to ~/.bashrc"; esac

if [ $ok = 1 ]; then
  say ""
  say "Next: run  browse start  and log in to the sites Claude may use, in that Chrome window."
  say "Its profile is ${BROWSE_PROFILE:-~/.config/chrome-debug}: keep it separate from your main one (see README, Security)."
else
  say ""; say "Install the missing parts and run install.sh again."; exit 1
fi
