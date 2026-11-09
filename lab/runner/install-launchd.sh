#!/bin/bash
# Install the discovery supervisor as a per-user macOS LaunchAgent.
#
#   ./lab/runner/install-launchd.sh [OUT_DIR] [CONFIG]
#
# RunAtLoad + KeepAlive restart the supervisor at login and after a crash; the
# campaign itself resumes from its per-pair checkpoints. A deliberate
# `cli.ts stop` pauses the campaign; the service stays loaded and waits for
# `cli.ts resume`. No sudo is needed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL="com.pmoneyonthaweb.decision-lab-discovery"
OUT="${1:-$ROOT/lab/runtime/discovery-continuous-24h}"
CONFIG="${2:-$ROOT/lab/experiments/discovery-continuous-24h.json}"
NODE="$(command -v node || true)"
TSX="$ROOT/node_modules/tsx/dist/cli.mjs"
SUPERVISE="$ROOT/lab/research/discovery/supervise.ts"

if [ ! -x "$NODE" ]; then echo "node not found on PATH" >&2; exit 1; fi
if [ ! -f "$TSX" ]; then echo "tsx not installed: run npm install" >&2; exit 1; fi
if [ ! -f "$CONFIG" ]; then echo "config not found: $CONFIG" >&2; exit 1; fi

mkdir -p "$OUT/logs" "$HOME/Library/LaunchAgents"
OUT="$(cd "$OUT" && pwd)"
CONFIG="$(cd "$(dirname "$CONFIG")" && pwd)/$(basename "$CONFIG")"
PLIST="$ROOT/lab/runner/$LABEL.plist"
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>unset NODE_OPTIONS; exec "$NODE" "$TSX" "$SUPERVISE" --config "$CONFIG" --out "$OUT"</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>$OUT/logs/launchd.out.log</string>
  <key>StandardErrorPath</key>
  <string>$OUT/logs/launchd.err.log</string>
</dict>
</plist>
EOF

plutil -lint "$PLIST" >/dev/null
cp "$PLIST" "$DEST"
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
# bootout is asynchronous; bootstrapping immediately can fail with EIO.
sleep 2
bootstrapped=0
for _ in 1 2 3; do
  if launchctl bootstrap "gui/$UID" "$DEST" 2>/dev/null; then bootstrapped=1; break; fi
  sleep 2
done
if [ "$bootstrapped" -ne 1 ]; then
  echo "failed to bootstrap $LABEL; inspect: launchctl print gui/$UID/$LABEL" >&2
  exit 1
fi
launchctl enable "gui/$UID/$LABEL"
launchctl kickstart -k "gui/$UID/$LABEL"

echo "installed $LABEL"
echo "  plist:    $DEST"
echo "  output:   $OUT"
echo "  config:   $CONFIG"
echo "  logs:     $OUT/logs/launchd.out.log"
echo "  status:   $ROOT/lab/runner/status-launchd.sh $OUT"
echo "  stop:     $NODE $TSX $ROOT/lab/research/discovery/cli.ts stop --out $OUT"
echo "  resume:   $NODE $TSX $ROOT/lab/research/discovery/cli.ts resume --out $OUT"
