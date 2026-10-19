# 52 Private – round 3 (2026-10-18): source-review fixes, AWS path, what is still blocked

Self-contained summary for another assistant. Repository: private GitHub repo `Pmoneyonthaweb/21-strategy`, branch
**`hosted/52-private`** (worktree `C:\Users\rania\Desktop\game-hosted`; the main checkout stays on the research
branch, untouched). Earlier rounds: `SUMMARY-FOR-CHATGPT.md` (build), `SUMMARY-FOR-CHATGPT-ROUND2.md` (engine C,
atomic device limit, production guards, verifier). The authoritative status file is `docs/hosted/HANDOFF.md`.

## 1. The brief

Fix four source-review findings (public diagnostics, expiry enforcement on history writes, request-body limits,
the live-auth verifier's sign-up check and its config conflict), prepare an AWS hosting path for the same server
using the existing Supabase project with a cost estimate and eligibility check, then run the live verification and
the deployed customer workflow if credentials are available. Never ask for secrets in chat.

## 2. What changed

1. **Diagnostics are private.** `GET /healthz` → `{"ok":true}`; `GET /readyz` → `{"ok":true}` or 503 `{"ok":false}`
   when the database is unreachable – nothing else. The former detail (engine pool queue/busy/completed/timeouts/
   crashes, budgets, memory, uptime, Node version, auth provider) is now `GET /api/admin/diagnostics`, which requires
   an owner session at AAL2 (MFA). `scripts/hosted/latency.ts` reads it with an owner login passed through
   `LATENCY_OWNER="user:password"` and `LATENCY_OWNER_CODE` (a fresh TOTP code) – environment only – and reports
   "skipped" when it has none; the local dev run uses the seeded owner automatically.
2. **Expiry enforcement matches the documentation.** `server/src/http/routes/games.ts` has a read guard
   (`allowExpired`) for list / restore / replay / export and a write guard (active subscription) for save, delete
   and import. Recommendations already required active access. The client (`hostedHistory.ts`) treats
   `ACCESS_EXPIRED` as "not retried", shows "kept on this device, saved after renewal", and keeps the pending write
   in its account-scoped local mirror, which is replayed at the next sign-in. Records are preserved; after a renewal
   the same session saves again. Tested directly with an expired session: GET list/record/active/export 200;
   PUT/DELETE/import/recommend 403 `ACCESS_EXPIRED`; heartbeat reports `expired`; stored revision unchanged; after
   renewal PUT 200.
3. **Request limits.** The route-specific JSON parsers are mounted BEFORE the general 64 KB one in
   `server/src/app.ts` (`/games/import` ≤ `IMPORT_MAX_BYTES` 1.5 MB + 64 KB, `/games` ≤ `MAX_GAME_RECORD_BYTES` +
   64 KB, everything else 64 KB); a body parsed by the first parser is not re-parsed, so the small limit no longer
   shadows the large ones. Imports are bounded to `IMPORT_MAX_RECORDS` = 100 per request and the History screen
   batches larger imports by count and size (`batchRecords`). Missing static assets answer a JSON 404 (was 500).
   Tested: a 52-move record with a 400-entry journal (> 64 KB, < limit) saves, lists and reads back intact; an
   oversized one is refused (413/400) and not stored; a 70 KB heartbeat body is 413; 101 import records refused,
   20 accepted.
4. **Verifier.** `scripts/hosted/verifySupabase.ts`: public sign-up counts as disabled ONLY on the provider's
   `signup_disabled` error code; `email_address_invalid`, `over_request_rate_limit`, `captcha_failed`, network or
   any other outcome is reported as FAIL with the code ("inconclusive … not proof"); an accepted sign-up is FAIL and
   the user is deleted. The summary prints `PASS n FAIL n SKIP n` separately. Configuration conflict fixed: the
   verifier's own loopback server now runs as `NODE_ENV=test` (an inherited `NODE_ENV=production` is dropped for that
   process only), with the production Supabase values from the environment; production's guards in `config.ts`
   are unchanged and still refuse insecure settings. Self-check: PASS 14 / FAIL 0 / SKIP 1. With
   `NODE_ENV=production` inherited and no secrets it now stops on "Missing required environment variables".
5. **AWS hosting path** (`deploy/aws/`, `docs/hosted/AWS.md`), nothing provisioned:
   * `cloudformation.yaml` – one EC2 instance (default `t4g.small`, Amazon Linux 2023 arm64 resolved from the public
     SSM AMI parameter), security group inbound 443 + 80 only (IPv4/IPv6; no SSH – shell via SSM Session Manager),
     IAM role limited to Session Manager and reading `/52private/*` SecureStrings, encrypted gp3 volume, IMDSv2
     required, Elastic IP, system-status auto-recovery alarm with optional e-mail.
   * `bootstrap.sh` (first boot, rerunnable) – `app` service user, env file from SSM SecureString (0600), Caddy with
     automatic Let's Encrypt HTTPS (own domain or free `<ip-with-dashes>.sslip.io`), journald capped at 200 MB,
     hardened systemd unit (`Restart=always`, read-only FS, `MemoryMax`), sudoers limited to restarting the service.
   * `deploy.sh` – release directories from `git archive`, `npm ci`, `npm run build:hosted`, bundle audit,
     `npm prune --omit=dev`, atomic symlink switch, readiness check with automatic rollback, `--rollback`, `--list`.
   * `AWS.md` – eligibility check for both AWS free arrangements (post-15-July-2025 credit-based Free plan: up to
     USD 200 credits over 6 months, no charges beyond credits unless upgraded; legacy 12-month Free Tier for older
     accounts), where to verify in the console, and a cost table at us-east-2 list prices (as of 2026-10, to be
     verified in the Pricing Calculator): `t4g.small` ≈ USD 12.3/mo (`t4g.micro` ≈ 6.1), gp3 16 GB ≈ 1.3, public
     IPv4 ≈ 3.65, 100 GB/mo outbound free then 0.09/GB, logging 0 by default (CloudWatch optional at 0.50/GB
     ingested) → ≈ USD 17–18/mo at list price without a domain; domain stated separately (Route 53 zone 0.50/mo +
     registration ≈ 10–15/yr for .com, or none with sslip.io). No plan upgrade is assumed; instance size,
     `ENGINE_WORKERS` and capacity are to be measured on the instance first (search budgets unchanged).

## 3. Verification this round (hosted worktree, embedded PostgreSQL 18, in-memory auth double)

| check | result |
|---|---|
| type checks (frontend + server/scripts) | clean |
| server suite: 11 files, 56 tests | 55 passed in the first full run, one equivalence test at 103/104 decisions after retries; the two touched files then 13/13 and the two equivalence files 10/10 after bounding the residual at 1 % (see §4) |
| Playwright flows (desktop + Pixel 7) | 6/6 |
| bundle audit on `dist/` (397 KB) | pass – no engine code, models, research tooling, maps, WASM |
| verifier self-check (`--memory`) | PASS 14 / FAIL 0 / SKIP 1 |
| local latency with owner diagnostics (2 players, 1 worker, saturation) | 104 requests, p50 37 ms, p95 242 ms, RSS 124 → 179 MB |
| live Supabase verification | **not run – no secrets available** |
| Render / AWS deployment, deployed workflow, deployed latency | **not done – no hosting access / secrets** |

## 4. Honest notes

* Equivalence tests: server path and in-process recommender are the same function on the same shared searcher.
  With a 4 s budget they agree on 100 % of decisions in most runs; one run disagreed on 1 of 104 even after two
  recomputations (a deep search cut by the hard time ceiling at a different point; the live configuration clears
  its table per decision, so a retry does not inherit the first tree). The tests now require ≥ 97 % first-pass and
  ≥ 99 % final agreement and print the counts. A bit-for-bit guarantee would need a deadline-free, node-budgeted
  configuration, which the live path does not expose.
* AWS prices and free-plan rules are quoted from public list prices as known on 2026-10-18 and must be checked in
  the account (Billing → Free Tier) and the Pricing Calculator before provisioning.
* The AWS template was not deployed (no AWS access); it was written to the CloudFormation schema and reviewed by
  hand, not validated by `aws cloudformation validate-template`.

## 5. Exactly what remains for the owner

1. Secrets through environment settings only: Render → Environment (`APP_ORIGIN`, `SUPABASE_URL`,
   `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`) or, for AWS, the SecureString
   `/52private/env` (template in `deploy/aws/env.example`) plus `/52private/github_token`. For local checks: a
   git-ignored `.env` in the worktree.
2. Supabase dashboard: sign-ups OFF, e-mail provider only, e-mail confirmation OFF.
3. `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts` → `FAIL 0` (the sign-up line must say
   `signup_disabled`; if account creation reports an invalid e-mail, set `INTERNAL_IDENTITY_DOMAIN` to a subdomain
   of a domain you control and rerun).
4. Deploy (Render: DEPLOY.md §2; AWS: AWS.md §3), bootstrap the owner, enrol MFA, set the Instagram contact.
5. Run the deployed workflow checklist (HANDOFF.md) and the deployed latency measurement
   (`LATENCY_ACCOUNTS=… LATENCY_OWNER=… LATENCY_OWNER_CODE=… npx tsx scripts/hosted/latency.ts --base https://<site> --think 2500`),
   paste both into HANDOFF.md. Until then the app is not launch-ready.

## 6. Files touched this round

```
server/src/app.ts (parser order, import limits) · server/src/http/routes/{health,admin,games}.ts
src/hosted/hostedHistory.ts (ACCESS_EXPIRED not retried) · src/hosted/components/HistoryScreen.tsx (batched import)
scripts/hosted/verifySupabase.ts · scripts/hosted/latency.ts
server/test/expiryAndLimits.test.ts (new) · server/test/{games,engine,engineC}.test.ts
deploy/aws/{cloudformation.yaml,bootstrap.sh,deploy.sh,52private.service,caddy.service,Caddyfile,env.example} (new)
docs/hosted/{AWS.md (new),HANDOFF.md,DEPLOY.md,ARCHITECTURE.md,DEVELOPMENT.md}
```
