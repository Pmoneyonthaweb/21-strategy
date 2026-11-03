#!/usr/bin/env bash
# Detached deployment for the tested online-hours release on the existing DigitalOcean server.
set -Eeuo pipefail
umask 077
repo=/opt/52-private
stage=/opt/52-private-lobby-stage
previous=2591e8d76d8b47b39e30f4911abb5eb126367a1a
target=a0da399bc4df914734d2cde3b0ebf579d7b3dcba
stopped=0
backup=
log(){ printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
fail(){
  local rc="$1" line="$2"
  trap - ERR HUP INT TERM
  set +e
  log "FAILED at line $line (exit $rc)."
  if [ "$stopped" = 1 ]; then
    log "Restoring the previous application and translating saved balances for its old access clock."
    systemctl stop 52private
    if node --env-file=/etc/52private/env "$backup/db-ops.mjs" rollback "$backup" &&
       sudo -u app git -C "$repo" reset --hard "$previous" &&
       tar -xzf "$backup/app.tar.gz" -C /opt 52-private/dist 52-private/server/dist &&
       chown -R app:app "$repo/dist" "$repo/server/dist" &&
       systemctl start 52private; then
      log "Previous service restarted. New hour tables and private backups retained."
    else
      log "Rollback needs attention. Backup: $backup; inspect the 52private journal."
    fi
  else
    log "Stopped before activation. The live application has not been changed."
  fi
  exit "$rc"
}
trap 'fail "$?" "$LINENO"' ERR
trap 'fail 130 "$LINENO"' HUP INT TERM

test "$(id -u)" = 0
exec 9>/run/52private-lobby-deploy.lock
flock -n 9
export NODE_EXTRA_CA_CERTS=/etc/52private/supabase-ca.crt
log "Checking the current release and staging checkout."
test -z "$(sudo -u app git -C "$repo" status --porcelain)"
current=$(sudo -u app git -C "$repo" rev-parse HEAD)
case "$current" in
  "$target") already=1 ;;
  "$previous") already=0 ;;
  *) log "Unexpected deployed commit $current. No activation attempted."; exit 1 ;;
esac
test -z "$(sudo -u app git -C "$stage" status --porcelain)"
case "$(sudo -u app git -C "$stage" rev-parse HEAD)" in
  "$previous"|"$target") ;;
  *) log "Unexpected staged checkout. No activation attempted."; exit 1 ;;
esac
sudo -u app git -C "$repo" diff --quiet "$previous" "$target" -- package.json package-lock.json
test -d "$stage/node_modules"
test -s /etc/52private/supabase-ca.crt
test -x /usr/lib/postgresql/17/bin/pg_dump
port=$(sudo -u app node --env-file=/etc/52private/env -p 'process.env.PORT || "3000"')
[[ "$port" =~ ^[0-9]+$ ]]
test "$port" -ge 1
test "$port" -le 65535
origin="http://127.0.0.1:$port"
systemctl is-active --quiet 52private
curl -fsS --max-time 10 "$origin/readyz" >/dev/null
if [ "$already" = 1 ]; then
  status=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"tabId":"deployment_probe"}' "$origin/api/presence/usage")
  test "$status" = 401
  log "LIVE: Expected online-hours release and service checks already pass. No migration or restart needed."
  exit 0
fi

log "Building the complete tested release in staging while the existing site stays online."
sudo -u app git -C "$stage" switch --detach "$target"
timeout --kill-after=10s 240s sudo -u app bash -c 'cd /opt/52-private-lobby-stage && npm run build:hosted'
test -s "$stage/dist/index.html"
test -s "$stage/server/dist/index.js"
test -s "$stage/server/dist/migrate.js"
backup="/root/52-private-online-hours-backup-$(date -u +%Y%m%d-%H%M%S)-$$"
mkdir -m 700 "$backup"
printf '%s\n' "$previous" > "$backup/commit.txt"
tar --exclude='52-private/node_modules' --exclude='52-private/.git' -czf "$backup/app.tar.gz" -C /opt 52-private
cp -a /etc/52private "$backup/config"
systemctl cat 52private > "$backup/52private.service"
cat > "$backup/db-ops.mjs" <<'NODE'
import pg from '/opt/52-private/node_modules/pg/lib/index.js';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
const mode=process.argv[2],dir=process.argv[3];
if(!['backup','prepare','rollback','verify'].includes(mode)||!dir)throw Error('Invalid operation');
if(mode==='backup'){
  const ca=dir+'/database-ca.crt';
  writeFileSync(ca,readFileSync('/etc/ssl/certs/ca-certificates.crt','utf8')+'\n'+readFileSync('/etc/52private/supabase-ca.crt','utf8'),{mode:0o600});
  const url=new URL(process.env.DATABASE_URL);
  let port=url.port||'5432';if(port==='6543'&&/supabase\.(co|com)$/.test(url.hostname))port='5432';
  const env={...process.env,PGHOST:url.hostname,PGPORT:port,PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1)),PGSSLMODE:'verify-full',PGSSLROOTCERT:ca,PGCONNECT_TIMEOUT:'15'};
  const dump=spawnSync('/usr/lib/postgresql/17/bin/pg_dump',['--schema=app','--format=custom','--no-owner','--no-acl','--file='+dir+'/database-app.dump'],{env,timeout:120000,encoding:'utf8'});
  if(dump.status!==0)throw Error('Database backup failed: '+(dump.stderr||dump.error?.message||'unknown error'));
  const check=spawnSync('/usr/lib/postgresql/17/bin/pg_restore',['--list',dir+'/database-app.dump'],{timeout:15000,encoding:'utf8'});
  if(check.status!==0 || !check.stdout.includes('accounts'))throw Error('Database backup archive verification failed');
  console.log('Private application database backup saved and archive checked.');
}else{
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_SSL==='disable'?undefined:{rejectUnauthorized:true},max:1});
  try{
    const columns=await pool.query("select 1 from information_schema.columns where table_schema='app' and table_name='accounts' and column_name='remaining_ms'");
    if(mode==='rollback' && !columns.rowCount){console.log('No balance migration to translate.');}
    else if(mode==='prepare'){
      const marker=await pool.query("select value from app.site_config where key='access_billing_mode'");
      if(marker.rows[0]?.value==='wall_clock'){
        await pool.query(`begin;
          lock table app.accounts in share row exclusive mode;
          update app.accounts set remaining_ms=least(315360000000,greatest(0,case when activated_at is null then coalesce(pending_hours,0)*3600000 else extract(epoch from(expires_at-now()))*1000 end)),usage_updated_at=now(),usage_lease_until=null,usage_version=usage_version+1;
          delete from app.usage_connections;
          update app.site_config set value='"online"'::jsonb where key='access_billing_mode';
          commit;`);
      }
      console.log('Online balance mode ready.');
    }else if(mode==='rollback'){
      await pool.query(`begin;
        lock table app.accounts in share row exclusive mode;
        update app.accounts set remaining_ms=greatest(0,remaining_ms-case when enabled and role='customer' and activated_at is not null then greatest(0,extract(epoch from(least(now(),coalesce(usage_lease_until,usage_updated_at))-usage_updated_at))*1000) else 0 end);
        update app.accounts set expires_at=case when activated_at is null then null else now()+remaining_ms*interval '1 millisecond' end,pending_hours=case when activated_at is null then remaining_ms/3600000 else null end,usage_updated_at=now(),usage_lease_until=null,usage_version=usage_version+1;
        delete from app.usage_connections;
        insert into app.site_config(key,value) values('access_billing_mode','"wall_clock"') on conflict(key) do update set value=excluded.value;
        commit;`);
      console.log('Unspent balances translated for the previous server; retained for recovery.');
    }else if(mode==='verify'){
      const r=await pool.query('select count(*) as n from app.accounts where remaining_ms<0 or remaining_ms>315360000000');
      if(Number(r.rows[0].n)!==0)throw Error('Invalid saved balances');
      const marker=await pool.query("select value from app.site_config where key='access_billing_mode'");
      if(marker.rows[0]?.value!=='online')throw Error('Online balance mode is not active');
      console.log('Saved balances and online billing mode verified.');
    }
  }finally{await pool.end();}
}
NODE
log "Saving and checking a fresh private database backup."
node --env-file=/etc/52private/env "$backup/db-ops.mjs" backup "$backup"
test -s "$backup/database-app.dump"
log "Applying the balance migration and installing the release; briefly restarting the service."
stopped=1
systemctl stop 52private
timeout --kill-after=10s 90s sudo -u app env NODE_EXTRA_CA_CERTS=/etc/52private/supabase-ca.crt node --env-file=/etc/52private/env "$stage/server/dist/migrate.js"
node --env-file=/etc/52private/env "$backup/db-ops.mjs" prepare "$backup"
sudo -u app git -C "$repo" merge --ff-only "$target"
cp -a "$stage/server/dist/." "$repo/server/dist/"
cp -a "$stage/dist/assets/." "$repo/dist/assets/"
install -o app -g app -m 644 "$stage/dist/index.html" "$repo/dist/.index-hours-next"
mv -f "$repo/dist/.index-hours-next" "$repo/dist/index.html"
chown -R app:app "$repo/dist" "$repo/server/dist"
systemctl start 52private
healthy=0
for attempt in $(seq 1 30); do
  if curl -fsS --max-time 2 "$origin/readyz" >/dev/null 2>&1; then healthy=1;break;fi
  sleep 1
done
test "$healthy" = 1
curl -fsS --max-time 10 "$origin/api/lobby" >/dev/null
curl -fsS --max-time 10 "$origin/" -o "$backup/served-index.html"
cmp "$stage/dist/index.html" "$backup/served-index.html"
status=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"tabId":"deployment_probe"}' "$origin/api/presence/usage")
test "$status" = 401
node --env-file=/etc/52private/env "$backup/db-ops.mjs" verify "$backup"
systemctl is-active --quiet 52private
test "$(sudo -u app git -C "$repo" rev-parse HEAD)" = "$target"
stopped=0
trap - ERR HUP INT TERM
log "LIVE: Online hours, add/remove hours and confirmed account deletion are installed."
log "Private rollback backup: $backup. Refresh all open website tabs to start the new access timer."
