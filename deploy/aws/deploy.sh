#!/bin/bash
# 52 Private – build a release from the repo and switch the service to it; roll back if it does not come up.
#   deploy.sh [branch-or-commit]      (run as the `app` user, or via `sudo -u app`; the first run is done by bootstrap.sh)
#   deploy.sh --rollback              (switch back to the previous release)
#   deploy.sh --list                  (show releases)
# Releases live in /opt/52private/releases/<utc-time>-<sha>; /opt/52private/current is a symlink to the live one.
set -euo pipefail

APP_DIR=/opt/52private
REPO_DIR=$APP_DIR/repo
RELEASES=$APP_DIR/releases
CURRENT=$APP_DIR/current
PORT=$(grep -E '^PORT=' /etc/52private/env 2>/dev/null | cut -d= -f2 || true); PORT=${PORT:-3000}

restart_and_check() {
  sudo -n systemctl restart 52private
  for i in $(seq 1 60); do
    sleep 1
    if curl -fsS "http://127.0.0.1:$PORT/readyz" >/dev/null 2>&1; then echo "   ready after ${i}s"; return 0; fi
  done
  return 1
}

if [ "${1:-}" = "--list" ]; then
  ls -1t $RELEASES; echo "current -> $(readlink $CURRENT || echo none)"; exit 0
fi

if [ "${1:-}" = "--rollback" ]; then
  PREV=$(ls -1t $RELEASES | sed -n 2p)
  [ -n "$PREV" ] || { echo "no previous release"; exit 1; }
  echo "== rolling back to $PREV"
  ln -sfn $RELEASES/$PREV $CURRENT
  restart_and_check && { echo "== rollback OK"; exit 0; } || { echo "== rollback FAILED – check journalctl -u 52private"; exit 1; }
fi

REF=${1:-hosted/52-private}
echo "== fetching $REF"
cd $REPO_DIR
git fetch --quiet origin "$REF" 2>/dev/null || git fetch --quiet origin
git checkout --quiet --detach "origin/$REF" 2>/dev/null || git checkout --quiet --detach "$REF"
SHA=$(git rev-parse --short HEAD)
REL=$RELEASES/$(date -u +%Y%m%d-%H%M%S)-$SHA
echo "== building release $REL"
mkdir -p "$REL"
git archive HEAD | tar -x -C "$REL"
cd "$REL"
npm ci --no-audit --no-fund
npm run build:hosted
npx tsx scripts/hosted/auditBundle.ts dist
npm prune --omit=dev --no-audit --no-fund

PREVIOUS=$(readlink $CURRENT || true)
ln -sfn "$REL" $CURRENT
if restart_and_check; then
  echo "== release $SHA is live"
  # keep the three newest releases
  ls -1t $RELEASES | tail -n +4 | while read -r old; do rm -rf "$RELEASES/$old"; done
else
  echo "== release $SHA did not become ready – rolling back"
  if [ -n "$PREVIOUS" ]; then ln -sfn "$PREVIOUS" $CURRENT; restart_and_check || true; fi
  exit 1
fi
