#!/bin/bash
# Connect Claude Code on this Mac to Brief Me.
# Adds global HTTP hooks to ~/.claude/settings.json so every local Claude Code session
# (terminal, IDE, the desktop app's Code tab) reports when it starts work, needs you, or finishes.
# Usage: ./claude-hooks.sh <hook token>     (remove:  ./claude-hooks.sh --remove)
set -euo pipefail
URL="${BRIEFME_URL:-https://brief-me-beige.vercel.app}/api/claude-hook"
SETTINGS="$HOME/.claude/settings.json"
mkdir -p "$HOME/.claude"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
cp "$SETTINGS" "$SETTINGS.bak-briefme"
/usr/bin/env python3 - "$SETTINGS" "$URL" "${1:-}" <<'PY'
import json, sys
path, url, token = sys.argv[1], sys.argv[2], sys.argv[3]
s = json.load(open(path))
hooks = s.setdefault("hooks", {})
# Drop any earlier Brief Me entries, keep everything else exactly as it was.
for ev in list(hooks):
    groups = [g for g in hooks[ev] if not any("claude-hook" in (h.get("url") or "") for h in g.get("hooks", []))]
    if groups: hooks[ev] = groups
    else: del hooks[ev]
if token != "--remove":
    if not token: sys.exit("Pass the hook token from Brief Me Settings.")
    # Stop and PermissionRequest may wait (only while you're away in Brief Me) for your answer from the app.
    plan = {"UserPromptSubmit": (None, 5), "Stop": (None, 295), "SessionEnd": (None, 5), "PermissionRequest": (None, 295),
            "Notification": ("permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input", 5)}
    for ev, (matcher, timeout) in plan.items():
        h = {"type": "http", "url": url, "headers": {"x-hook-token": token}, "timeout": timeout}
        g = {"hooks": [h]}
        if matcher: g["matcher"] = matcher
        hooks.setdefault(ev, []).append(g)
if not hooks: s.pop("hooks", None)
json.dump(s, open(path, "w"), indent=2)
print("Removed Brief Me hooks." if token == "--remove" else "Brief Me now hears Claude Code on this Mac. New sessions pick it up; restart open ones.")
PY
