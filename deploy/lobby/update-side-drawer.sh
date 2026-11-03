#!/usr/bin/env bash
# Run as root in a transient systemd unit. Client-only release; keeps the server running.
set -Eeuo pipefail
umask 077
repo=/opt/52-private
stage=/opt/52-private-lobby-stage
previous=b81c8aeb6188d0c8b3020cf2f843ed5fd788ee92
target=2591e8d76d8b47b39e30f4911abb5eb126367a1a
switching=0
backup=
rollback_commit=
log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail() {
  local rc="$1" line="$2"
  trap - ERR HUP INT TERM
  set +e
  log "FAILED at line $line (exit $rc)."
  if [ "$switching" = 1 ]; then
    log "Restoring the previous client. The running server and database were not changed."
    install -o app -g app -m 644 "$backup/index.html" "$repo/dist/.index-drawer-rollback"
    mv -f "$repo/dist/.index-drawer-rollback" "$repo/dist/index.html"
    if [ "$(sudo -u app git -C "$repo" rev-parse HEAD)" = "$target" ] &&
       [ -z "$(sudo -u app git -C "$repo" status --porcelain)" ]; then
      sudo -u app git -C "$repo" reset --hard "$rollback_commit"
    fi
    log "Rollback attempted; retained client backup: $backup"
  else
    log "Stopped before activation; live application unchanged."
  fi
  exit "$rc"
}
trap 'fail "$?" "$LINENO"' ERR
trap 'fail 130 "$LINENO"' HUP INT TERM

test "$(id -u)" = 0
exec 9>/run/52private-lobby-deploy.lock
flock -n 9
log "Checking the current release and the client-only update."
test -z "$(sudo -u app git -C "$repo" status --porcelain)"
rollback_commit=$(sudo -u app git -C "$repo" rev-parse HEAD)
case "$rollback_commit" in
  "$previous"|"$target") ;;
  *) log "Unexpected deployed commit: $rollback_commit. No activation attempted."; exit 1 ;;
esac
# Refuse to use this no-restart procedure for any backend, dependency or engine changes.
sudo -u app git -C "$repo" diff --quiet "$previous" "$target" -- server shared package.json package-lock.json scripts vite.config.ts src/engine src/config src/strategies src/types
while IFS= read -r changed; do
  case "$changed" in
    src/hosted/*|e2e/lobby.spec.ts|docs/hosted/PLAYER-LOBBY.md) ;;
    *) log "Unexpected changed path: $changed"; exit 1 ;;
  esac
done < <(sudo -u app git -C "$repo" diff --name-only "$previous" "$target")
test -z "$(sudo -u app git -C "$stage" status --porcelain)"
case "$(sudo -u app git -C "$stage" rev-parse HEAD)" in
  "$previous"|"$target") ;;
  *) log "Unexpected staged checkout. No activation attempted."; exit 1 ;;
esac
test -d "$stage/node_modules"
port=$(sudo -u app node --env-file=/etc/52private/env -p 'process.env.PORT || "3000"')
[[ "$port" =~ ^[0-9]+$ ]]
test "$port" -ge 1
test "$port" -le 65535
origin="http://127.0.0.1:$port"
systemctl is-active --quiet 52private
curl -fsS --max-time 10 "$origin/readyz" >/dev/null

log "Building the tested client in staging while the current site stays online."
sudo -u app git -C "$stage" switch --detach "$target"
timeout --kill-after=10s 180s sudo -u app bash -c 'cd /opt/52-private-lobby-stage && npm run build'
test -s "$stage/dist/index.html"
test -d "$stage/dist/assets"
# Retain every existing hashed asset for already-open browser sessions.
backup="/root/52-private-drawer-backup-$(date -u +%Y%m%d-%H%M%S)-$$"
mkdir -m 700 "$backup"
cp -a "$repo/dist/index.html" "$backup/index.html"
printf '%s\n' "$rollback_commit" > "$backup/commit.txt"
cp -a "$stage/dist/assets/." "$repo/dist/assets/"
chown -R app:app "$repo/dist/assets"
test -z "$(sudo -u app git -C "$repo" status --porcelain)"
test "$(sudo -u app git -C "$repo" rev-parse HEAD)" = "$rollback_commit"
switching=1
sudo -u app git -C "$repo" merge --ff-only "$target"
install -o app -g app -m 644 "$stage/dist/index.html" "$repo/dist/.index-drawer-next"
mv -f "$repo/dist/.index-drawer-next" "$repo/dist/index.html"

log "Checking the served page and its new assets."
curl -fsS --max-time 10 "$origin/" -o "$backup/served-index.html"
cmp "$stage/dist/index.html" "$backup/served-index.html"
node --input-type=module - "$stage/dist/index.html" > "$backup/assets.txt" <<'NODE'
import { readFileSync } from 'node:fs';
const html = readFileSync(process.argv[2], 'utf8');
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"\s]+)"/g)].map(m => m[1]);
if (assets.length < 2) throw new Error('Expected client script and stylesheet.');
for (const asset of assets) console.log(asset);
NODE
while IFS= read -r asset; do
  curl -fsS --max-time 10 "$origin$asset" -o "$backup/asset-check"
  cmp "$stage/dist$asset" "$backup/asset-check"
done < "$backup/assets.txt"
curl -fsS --max-time 10 "$origin/api/lobby" >/dev/null
curl -fsS --max-time 10 "$origin/readyz" >/dev/null
systemctl is-active --quiet 52private
test "$(sudo -u app git -C "$repo" rev-parse HEAD)" = "$target"
switching=0
trap - ERR HUP INT TERM
log "LIVE: Players side tab installed; new page/assets, lobby API and readiness passed."
log "Client rollback backup: $backup. Refresh the browser to load the side tab."
