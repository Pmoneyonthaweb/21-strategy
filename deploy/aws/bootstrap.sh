#!/bin/bash
# 52 Private – first-boot setup on Amazon Linux 2023 (called by the CloudFormation user-data from the cloned repo).
# Idempotent: safe to rerun. Inputs (environment): DOMAIN (may be empty), SSM_PREFIX, REPO_URL, BRANCH.
set -euo pipefail

APP_DIR=/opt/52private
REPO_DIR=$APP_DIR/repo
ENV_FILE=/etc/52private/env
SSM_PREFIX=${SSM_PREFIX:-/52private}
DOMAIN=${DOMAIN:-}

echo "== service user and directories"
id -u app >/dev/null 2>&1 || useradd --system --home-dir $APP_DIR --shell /sbin/nologin app
mkdir -p $APP_DIR/releases /etc/52private
chown -R app:app $APP_DIR

echo "== production environment from SSM Parameter Store (SecureString ${SSM_PREFIX}/env) -> $ENV_FILE (0600, app)"
aws ssm get-parameter --name "${SSM_PREFIX}/env" --with-decryption --query Parameter.Value --output text > $ENV_FILE.tmp
grep -q '^NODE_ENV=production' $ENV_FILE.tmp || { echo "ERROR: ${SSM_PREFIX}/env must contain NODE_ENV=production"; exit 1; }
grep -q '^PORT=' $ENV_FILE.tmp || echo 'PORT=3000' >> $ENV_FILE.tmp
mv $ENV_FILE.tmp $ENV_FILE
chown app:app $ENV_FILE && chmod 0600 $ENV_FILE

echo "== public host name"
if [ -z "$DOMAIN" ]; then
  PUBLIC_IP=$(curl -s -H "X-aws-ec2-metadata-token: $(curl -s -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')" http://169.254.169.254/latest/meta-data/public-ipv4)
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
fi
echo "   https://$DOMAIN"
# APP_ORIGIN in the env must match the public origin (CSRF + cookies); set it if the owner left it empty
if ! grep -q '^APP_ORIGIN=' $ENV_FILE; then echo "APP_ORIGIN=https://$DOMAIN" >> $ENV_FILE; fi

echo "== Caddy (automatic HTTPS via Let's Encrypt / ZeroSSL)"
if ! command -v caddy >/dev/null; then
  dnf -y install 'dnf-command(copr)' && dnf -y copr enable @caddy/caddy epel-9-$(uname -m) && dnf -y install caddy || {
    echo "copr unavailable – installing the Caddy binary from GitHub releases"
    ARCH=$(uname -m); case $ARCH in aarch64) CARCH=arm64;; x86_64) CARCH=amd64;; esac
    curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=$CARCH" -o /usr/local/bin/caddy && chmod +x /usr/local/bin/caddy
    id -u caddy >/dev/null 2>&1 || useradd --system --home-dir /var/lib/caddy --shell /sbin/nologin caddy
    mkdir -p /etc/caddy /var/lib/caddy && chown caddy:caddy /var/lib/caddy
    install -m 0644 $REPO_DIR/deploy/aws/caddy.service /etc/systemd/system/caddy.service
  }
fi
sed "s/__DOMAIN__/$DOMAIN/" $REPO_DIR/deploy/aws/Caddyfile > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now caddy
systemctl restart caddy

echo "== journald size cap (logs stay on the instance; no CloudWatch agent by default)"
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/52private.conf
systemctl restart systemd-journald

echo "== systemd service"
install -m 0644 $REPO_DIR/deploy/aws/52private.service /etc/systemd/system/52private.service
systemctl daemon-reload
systemctl enable 52private
# deploy.sh (run as `app`) may restart the service and nothing else
printf 'app ALL=(root) NOPASSWD: /usr/bin/systemctl restart 52private, /usr/bin/systemctl status 52private\n' > /etc/sudoers.d/52private
chmod 0440 /etc/sudoers.d/52private
# deploy.sh needs the repo writable by app (git fetch / checkout)
chown -R app:app $REPO_DIR

echo "== first release"
sudo -u app -H bash $REPO_DIR/deploy/aws/deploy.sh "${BRANCH:-hosted/52-private}"

echo "== done: https://$DOMAIN  (journalctl -u 52private -f; journalctl -u caddy -f)"
