# 52 Private on AWS (alternative to Render)

The same Node server and engine worker threads, on one small EC2 instance, with the existing Supabase project for
auth and data. Reproducible from `deploy/aws/`: a CloudFormation template (network rules, IAM, instance, Elastic IP,
auto-recovery alarm), a first-boot script, a release/rollback script, the systemd unit, the Caddy config. Nothing in
these files contains a secret; secrets live in SSM Parameter Store as SecureStrings and never leave the instance.

**Read §1 first and verify your own account's allowance before creating anything. Nothing here upgrades a billing
plan or assumes free hosting.**

## 1. Eligibility – check before provisioning

AWS has two different free arrangements, and which one applies depends on when the account was created:

* **Accounts created on or after 15 July 2025 ("Free plan" with credits)**: new accounts start on the *free account
  plan* with up to USD 200 of credits (USD 100 at sign-up, up to USD 100 more for completing activities), valid for
  up to 6 months; the account cannot incur charges beyond the credits unless it is upgraded to a *paid plan*, and
  some services/instance sizes are not available on the free plan. Credits cover eligible EC2, EBS, data transfer
  and the public-IPv4 charge while they last.
* **Older accounts**: the legacy 12-month Free Tier (e.g. 750 h/month of `t2.micro`/`t3.micro` – not `t4g`,
  which has its own trial – 30 GB EBS, 100 GB outbound) for the first 12 months, then list prices.

How to check: AWS console → **Billing and Cost Management → Free Tier** (shows the plan type, remaining credits or
remaining monthly allowances) and **Billing → Budgets** (set a USD 1 alert). The official pages are
https://aws.amazon.com/free/ and the Free Tier section of the Billing documentation. Do this before step 3; the
template's defaults (`t4g.small`, 16 GB gp3, one Elastic IP) are small but **not** free under every arrangement.

Supabase stays on its Free plan (the existing project `52-private`); it pauses after a week without traffic – the
owner restores it from the Supabase dashboard (or the server's first request fails until then).

## 2. Cost estimate (us-east-2, on-demand list prices as of 2026-10; verify in the AWS Pricing Calculator)

| item | monthly (730 h) | note |
|---|---|---|
| EC2 `t4g.small` (2 vCPU arm64, 2 GB) | ≈ USD 12.3 (`t4g.micro` 1 GB ≈ 6.1; `t3.micro` x86 ≈ 7.6) | the engine runs one worker thread; 2 GB leaves headroom (measured RSS on the PC ≈ 150–250 MB per process incl. one worker – measure on the instance) |
| EBS gp3 16 GB (encrypted) | ≈ USD 1.3 | USD 0.08 / GB-month |
| Public IPv4 (one Elastic IP, attached) | ≈ USD 3.65 | USD 0.005 / h since Feb 2024; covered by the legacy Free Tier's 750 h for 12 months |
| Data transfer out | USD 0 up to 100 GB/month across the account, then USD 0.09 / GB | the app sends a few KB per card; negligible |
| Logging | USD 0 with the default (journald on the instance, 200 MB cap, Caddy access log rotated) | CloudWatch Logs would add USD 0.50 / GB ingested + 0.03 / GB-month stored (first 5 GB free) – optional |
| SSM Parameter Store (standard), Session Manager, CloudFormation, the recovery alarm | USD 0 | advanced parameters are not used |
| **Total, no domain** | **≈ USD 17–18 / month** at list price; ≈ 6–7 with `t4g.micro` | credits / Free Tier may cover part or all of it – see §1 |
| **Domain (separate)** | Route 53 hosted zone USD 0.50 / month + registration (typically USD 10–15 / year for .com, varies by TLD) – or register elsewhere | not needed: the default uses `<ip-with-dashes>.sslip.io` (free DNS; Let's Encrypt issues certificates for it) |

Stopping the instance stops the compute charge but not the EBS and the Elastic IP charges; deleting the stack
removes everything (the EIP is released). No reserved instances / savings plans are assumed.

## 3. Provisioning (once)

1. **Supabase**: as in DEPLOY.md §1 (sign-ups off, e-mail provider only, no confirmation); collect
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`.
2. **GitHub token**: a fine-grained personal access token with *Contents: read-only* on the private repo (the instance
   clones `hosted/52-private` with it). Expiry 1 year; note the date.
3. **Secrets into Parameter Store** (region of the stack, e.g. `us-east-2`; from your machine with the AWS CLI logged
   in to the account – the values are typed into the console or read from a local file, never pasted into chat):

   ```bash
   # the production environment file (copy deploy/aws/env.example, fill the values; APP_ORIGIN may stay empty)
   aws ssm put-parameter --region us-east-2 --name /52private/env --type SecureString --value "file://./env.production" --overwrite
   aws ssm put-parameter --region us-east-2 --name /52private/github_token --type SecureString --value "github_pat_…" --overwrite
   ```

   Generate `SESSION_SECRET` with `openssl rand -base64 48`. `ENGINE_WORKERS=1` for `t4g.small`/`micro`.
4. **Create the stack**:

   ```bash
   aws cloudformation deploy --region us-east-2 --stack-name 52private --template-file deploy/aws/cloudformation.yaml \
     --capabilities CAPABILITY_IAM --parameter-overrides InstanceType=t4g.small DomainName= AlertEmail=you@example.com
   aws cloudformation describe-stacks --region us-east-2 --stack-name 52private --query "Stacks[0].Outputs"
   ```

   With `DomainName=` empty the site is `https://<elastic-ip-with-dashes>.sslip.io`. With your own domain: create the
   stack, read `PublicIp`, point an A record at it, then update the stack with `DomainName=play.example.com`
   (Caddy obtains the certificate at the next restart). The first boot takes 5–10 minutes (packages, `npm ci`,
   build, bundle audit, certificate). Watch it: `aws ssm start-session --target <InstanceId>` then
   `sudo tail -f /var/log/52private-bootstrap.log`.
5. **Owner bootstrap** (from the SSM session; no SSH port exists):

   ```bash
   sudo -u app -H bash -c 'cd /opt/52private/current && set -a && . /etc/52private/env && set +a && npm run bootstrap:owner -- --username <you>'
   ```

   Then sign in, enrol the authenticator (Dashboard → Settings), set the Instagram contact (DEPLOY.md §3–4).

## 4. What the files do

* `cloudformation.yaml` – security group (inbound 443 + 80 only, IPv4 and IPv6; no SSH), IAM role limited to
  Session Manager and reading `/52private/*` parameters, encrypted gp3 volume, IMDSv2 required, Elastic IP,
  system-status recovery alarm (optional e-mail), latest Amazon Linux 2023 AMI resolved at deploy time.
* `bootstrap.sh` – creates the unprivileged `app` user, writes `/etc/52private/env` (0600) from the SecureString,
  installs Caddy (copr package, GitHub binary as fallback), caps journald, installs the systemd unit, builds the
  first release. Rerunnable.
* `deploy.sh` – `git archive` of the requested ref into `/opt/52private/releases/<time>-<sha>`, `npm ci`,
  `npm run build:hosted` (type checks + Vite + esbuild server bundle), the browser-bundle audit, `npm prune
  --omit=dev`, atomic switch of the `current` symlink, restart, readiness check with **automatic rollback** to the
  previous release if `/readyz` does not answer within 60 s; `--rollback` and `--list` by hand; keeps three releases.
* `52private.service` – `Restart=always`, `EnvironmentFile=/etc/52private/env`, read-only filesystem except
  `/tmp`, `MemoryMax=1400M` (raise with the instance), no new privileges.
* `Caddyfile` – HTTPS with automatic certificates, HSTS, JSON access log rotated at 20 MB × 3, one proxy hop to
  `127.0.0.1:3000` (the app has `TRUST_PROXY=1`).
* `env.example` – the shape of the SecureString; placeholders are refused by the server in production.

## 5. Operating

| task | command (inside `aws ssm start-session --target <InstanceId>`) |
|---|---|
| deploy the latest `hosted/52-private` | `sudo -u app -H bash /opt/52private/repo/deploy/aws/deploy.sh hosted/52-private` |
| deploy a specific commit | `sudo -u app -H bash /opt/52private/repo/deploy/aws/deploy.sh <sha>` |
| roll back | `sudo -u app -H bash /opt/52private/repo/deploy/aws/deploy.sh --rollback` |
| logs | `sudo journalctl -u 52private -f` · `sudo journalctl -u caddy -f` · `/var/log/caddy/access.log` |
| rotate a secret | `aws ssm put-parameter … --overwrite`, then `sudo bash /opt/52private/repo/deploy/aws/bootstrap.sh` (rewrites the env file, restarts) |
| diagnostics | owner-only `GET /api/admin/diagnostics` (memory, pool, budgets); public `/readyz` is only a status |
| measure | `LATENCY_ACCOUNTS=… LATENCY_OWNER=… LATENCY_OWNER_CODE=… npx tsx scripts/hosted/latency.ts --base https://<site> --think 2500` (DEPLOY.md §7) |

Migrations run on service start. Backups: DEPLOY.md §5 (Supabase holds every row; the instance holds nothing but
code and logs, so it can be recreated from the stack at any time).

## 6. Not decided here

Instance size and `ENGINE_WORKERS` beyond 1, and any claim about how many customers the instance serves at once:
measure on the instance first (`scripts/hosted/latency.ts --base …`), then size. The search budgets
(`ENGINE_TIME_BUDGET_MS` / `ENGINE_ENDGAME_BUDGET_MS`) stay at the documented defaults until a measurement on the
deployed instance says otherwise.
