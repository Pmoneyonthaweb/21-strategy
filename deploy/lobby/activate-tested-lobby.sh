#!/usr/bin/env bash
# Run as root through a transient systemd unit, independent of the SSH terminal.
# Activates only the reviewed b81c8ae build; does not modify environment or restore database data.
set -Eeuo pipefail
umask 077

repo=/opt/52-private
stage=/opt/52-private-lobby-stage
backup=/root/52-private-backup-20261103-162007
target=b81c8aeb6188d0c8b3020cf2f843ed5fd788ee92
previous=76e8d2966ab69b08ee4d3d4aa4422faef211727e
activating=0

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail() {
  local rc="$1" line="$2"
  trap - ERR HUP INT TERM
  set +e
  log "FAILED at line $line (exit $rc)."
  if [ "$activating" = 1 ]; then
    log "Restoring the previous application build. Database tables are retained."
    systemctl stop 52private
    if sudo -u app git -C "$repo" reset --hard "$previous" &&
       tar -xzf "$backup/app.tar.gz" -C "$repo" --strip-components=1 52-private/dist 52-private/server/dist &&
       chown -R app:app "$repo/dist" "$repo/server/dist" &&
       systemctl start 52private; then
      log "Previous build restarted."
      systemctl is-active 52private
    else
      log "Rollback needs attention. Inspect the 52private service journal."
    fi
  else
    log "Stopped before application activation; current service was not changed by this job."
  fi
  exit "$rc"
}
trap 'fail "$?" "$LINENO"' ERR
trap 'fail 130 "$LINENO"' HUP INT TERM

test "$(id -u)" = 0
exec 9>/run/52private-lobby-deploy.lock
if ! flock -n 9; then
  log "Another lobby deployment job is already running."
  exit 1
fi

log "Checking backups, checkout and staged build."
test -s "$backup/database-app.dump"
test -s "$backup/app.tar.gz"
test -z "$(sudo -u app git -C "$repo" status --porcelain)"
current=$(sudo -u app git -C "$repo" rev-parse HEAD)
case "$current" in
  "$previous"|"$target") ;;
  *) log "Unexpected deployed commit $current. No activation attempted."; exit 1 ;;
esac
test "$(sudo -u app git -C "$stage" rev-parse HEAD)" = "$target"
test -s "$stage/dist/index.html"
test -s "$stage/server/dist/index.js"
test -s "$stage/server/dist/migrate.js"
sudo -u app git -C "$repo" diff --quiet "$previous" "$target" -- package.json package-lock.json
tar -tzf "$backup/app.tar.gz" 52-private/dist/index.html 52-private/server/dist/index.js >/dev/null
port=$(sudo -u app node --env-file=/etc/52private/env -p 'process.env.PORT || "3000"')
[[ "$port" =~ ^[0-9]+$ ]]
test "$port" -ge 1
test "$port" -le 65535

if [ "$current" = "$target" ] && systemctl is-active --quiet 52private &&
   curl -fsS --max-time 5 "http://127.0.0.1:$port/readyz" >/dev/null &&
   curl -fsS --max-time 5 "http://127.0.0.1:$port/api/lobby" >/dev/null &&
   curl -fsS --max-time 5 "http://127.0.0.1:$port/lobby" >/dev/null; then
  log "LIVE: expected commit and all three HTTP checks already pass. No restart needed."
  exit 0
fi

# Do not race a migration still running from an earlier SSH session.
other_migrations=$(pgrep -f '[/]opt/52-private-lobby-stage/server/dist/migrate.js' || true)
if [ -n "$other_migrations" ]; then
  log "An earlier staged migration is still running (PID: $other_migrations). No activation attempted."
  exit 1
fi

log "Applying pending additive migrations (90-second limit)."
timeout --kill-after=10s 90s sudo -u app env NODE_EXTRA_CA_CERTS=/etc/52private/supabase-ca.crt \
  node --env-file=/etc/52private/env "$stage/server/dist/migrate.js"

if [ "$current" != "$target" ]; then
  sudo -u app git -C "$repo" merge --ff-only "$target"
fi
activating=1
log "Installing the prebuilt client and server; briefly restarting 52private."
systemctl stop 52private
cp -a "$stage/dist/." "$repo/dist/"
cp -a "$stage/server/dist/." "$repo/server/dist/"
chown -R app:app "$repo/dist" "$repo/server/dist"
systemctl start 52private

healthy=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 2 "http://127.0.0.1:$port/readyz" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 1
done
test "$healthy" = 1
curl -fsS --max-time 10 "http://127.0.0.1:$port/api/lobby" >/dev/null
curl -fsS --max-time 10 "http://127.0.0.1:$port/lobby" >/dev/null
systemctl is-active --quiet 52private
activating=0
trap - ERR HUP INT TERM
log "LIVE: b81c8ae is active; readiness, lobby API and lobby page all passed."
