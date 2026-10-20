# 52 Private – README for another assistant (state as of 2026-10-19)

This file explains the whole hosted product in one place so a second assistant can reason about it without the
repository open. It replaces nothing: the per-round summaries (`SUMMARY-FOR-CHATGPT.md`, `-ROUND2.md`,
`-ROUND3.md`) hold the detail of each session, and `HANDOFF.md` is the authoritative status file.

## 0. Ten-line orientation

* **What it is.** A private, invitation-only subscription website around an existing strategy "companion" for a
  four-column "21" card game. Customers log in with a username and password that the owner hands out after an
  Instagram DM. There is no public registration. Access is sold as Daily (24 h), Weekly (168 h) or Custom, and a
  small red countdown shows the remaining time.
* **What is secret.** The decision engines (search + learned leaf models). They run only on the server inside worker
  threads. The browser receives the board rules and a stripped-down answer (which column to play, or hold, plus
  bust/recovery flags). The production bundle is audited for engine code on every build.
* **Where.** Private GitHub repo `Pmoneyonthaweb/21-strategy`, branch **`hosted/52-private`** (head `b6d9862`),
  checked out as a git worktree at `C:\Users\rania\Desktop\game-hosted`. The research app lives on other branches
  and is untouched. Supabase project **Cheatcode21** (ref `laotaldvsqcmufgrrvci`, us-east-1, Free plan, organisation
  "P$") holds the schema with zero accounts since 2026-10-20; the earlier project `52-private` is retired.
* **Status.** Code, tests and docs are complete and pushed. **Current plan (round 5, 2026-10-20): a pilot for fewer
  than five testers on the owner's Windows PC behind a Cloudflare Quick Tunnel with a NEW Supabase project**
  (`docs/hosted/WINDOWS-TUNNEL.md`). Everything that runs without the new project's values passes. **Not ready for
  testers yet**: the owner has to enter the secret key and database URL of the new project (Cheatcode21, schema
  applied) into the protected `.env`, run the live verifier, start the site, create the owner and run the phone checklist. Section 7 lists the
  exact remaining steps.
* **Rules for anyone continuing.** Never ask the owner to paste secrets into chat (they go into environment settings).
  Never advertise engine C as better than B (the research verdict is inconclusive). Never retrain or alter engines.
  Do not rebuild from scratch. After every finished task write a `SUMMARY-FOR-CHATGPT*.md` and give its path.

## 1. Product behaviour

| area | behaviour |
|---|---|
| Login | Username + password. Generic error for unknown user and wrong password, with a dummy hash check so timing is equal. Per-IP (generous) and per-username (tight) rate limits, never a permanent block. |
| Accounts | Created only by the owner in the dashboard: plan preset (Regular / Premium / Experimental / Custom), duration, activation mode, optional device limit, payment reference, note. Password shown once with a Copy button. |
| Plans → engines | Regular = A. Premium = B. Experimental = C + B. Custom = any explicit set, including the Blitz preset (a different game). Customer-facing engine names are configurable; engine ids never reach the UI. |
| Subscription clock | Daily exactly 24 h, Weekly exactly 168 h, Custom hours or an explicit timestamp. Activation at first successful login (default, applied exactly once even under concurrent logins) or immediately. Renewal = `max(expires_at, now) + hours`, idempotent by client key. Suspension is independent and survives renewals. |
| Countdown | Red `HHH:MM:SS`, driven by the server clock (`serverNow` on every response). Reaching zero only re-reads `/api/me`; the server enforces expiry on every request regardless of the device clock. |
| Expired customer | Taken out of the game to a renewal screen ("Your access has expired. DM us on Instagram to renew."). Engine requests, saves, deletes and imports answer 403 `ACCESS_EXPIRED`; history stays readable and exportable; records are kept; an unsaved game is kept on the device and saved after renewal. |
| Device limit | Optional `max_sessions` per account; tabs of one browser share one session; the oldest excess session is revoked atomically under a row lock. |
| History | Server-side per-account records with strictly increasing revisions (older/duplicate writes answer 409). Incremental saves on each move, "Saved" only after confirmation, retry with back-off, account-scoped local mirror, restore after reload, export (JSON or ZIP), import (batched, ≤ 100 records per request). |
| Presence | Heartbeat per tab every 25 s and on visibility changes; `pagehide` beacon; stale after 90 s. Dashboard shows Connected – visible / background / Connection lost / Logged out per account. |
| Login records | Server-observed IP (trusted proxy hops configurable), timestamp, session id, coarse device label. Raw IPs nulled after 30 days by an hourly job; events kept. |
| Owner dashboard (`/admin`) | Overview, customer table with filters, create/renew/expire/activate/suspend/reset-password/revoke sessions, engine grants, presets, presence tab, settings (TOTP enrolment, site name, Instagram handle, engine names, IP retention, presets), audit log, private diagnostics. Never shows a customer's live board. Every admin route requires the owner role from the database row **and** a verified TOTP factor (`ADMIN_MFA_REQUIRED=true` in production). |
| Privacy page | Describes presence, IP records and retention, including that the owner may consult connection status. |

## 2. Engines (identities verified in the repo, nothing retrained)

| id | what it is | notes |
|---|---|---|
| `engine_a` | Optimal-8 search + leaf model `streak-full-v2` | Regular |
| `engine_b` | Optimal-8 search + leaf model `maze-lin-v1c` | Premium; best reported model |
| `engine_c` | Optimal-8 search + leaf model `maze-lin-v2a` (round-2 refit of B) | Experimental. Hash-pinned (`2432ca10…6daa` / model.json `06fc84e9…e1e9`), rules version and shape validated at start-up; unavailable rather than substituted if validation fails. Research verdict: C − B +24.0 [−1.8, +50.2] on 5,000 decks, predeclared criterion **failed** → not proven better than B; C − A +77 [+43, +113]. |
| `engine_blitz` | 21 Blitz preset of Optimal-8 | Custom plans only (different game) |

Live search configuration: `OPTIMAL_LIVE_SEARCH` with `ENGINE_TIME_BUDGET_MS=80` and `ENGINE_ENDGAME_BUDGET_MS=400`.
The research app pondered the next decision in a background worker; the server does not. Measured effect at
production budgets (engine A, 40 decks, same model and decks): hosted − app +51 [−217, +319], 97.8 % identical moves,
i.e. statistically indistinguishable on these decks; depth can only be bought with latency.

Equivalence guarantee: the server path and the in-process recommender are the same function on the same shared
searcher. Tests run both on whole decks with a 4 s budget and require ≥ 97 % first-pass and ≥ 99 % final agreement
(one decision in 104 once differed after retries because a deep search was cut by the hard time ceiling at a
different point). A bit-for-bit guarantee would need a deadline-free, node-budgeted configuration the live path
does not expose.

## 3. Architecture

```
browser (src/hosted, React 19)  --HTTPS, cookie session, JSON-->  Node 22 web service (server/, Express 5 + TS, esbuild bundle)
   rules + board only, no engine code                               worker_threads engine pool (src/engine/* + models)
   service worker caches only hashed assets                         --pg--> Supabase Postgres, schema `app`
                                                                    --supabase-js (service role)--> Supabase Auth (passwords, owner TOTP)
```

* `shared/api.ts` is the wire contract. A recommendation is exactly
  `{ action, column, holdColumn, busts, recovery, requestId, revision, serverNow }`.
* `server/src/engine/registry.ts` is the only mapping from engine id to code/model/config. `compute.ts` rebuilds a
  legal state from the DTO and runs the app's own `createOptimalRecommender`; `pool.ts` queues jobs onto worker
  threads with a per-account in-flight cap and a timeout (a stuck worker is replaced). `ENGINE_WORKERS`: `"N"`
  threads, `"0"` inline, empty = auto (CPUs − 1, clamped 1…4).
* Every engine request checks session → account enabled → subscription active (DB clock) → engine granted and
  available → request legality → compute → **re-check** all of it before answering (a result computed for an
  account that expired or signed out meanwhile is withheld).
* Sessions: cookie `<id>.<secret>`, only `HMAC(SESSION_SECRET, secret)` stored, HttpOnly/Secure/SameSite=Lax, 7-day
  sliding idle and 30-day absolute expiry, revocation. Supabase JWTs never reach the browser.
* Username → opaque Supabase identity `<random>@<identity domain>` (default `id.<host of APP_ORIGIN>`; reserved TLDs
  such as `.invalid`/`.test` are rejected by Supabase; `INTERNAL_IDENTITY_DOMAIN` overrides).
* CSRF: header `X-Requested-With: 52private` + Origin/Referer = `APP_ORIGIN` + `Sec-Fetch-Site` same-origin/none.
  CSP, nosniff, no-referrer, HSTS, `Cache-Control: no-store` on `/api`, parameterised SQL everywhere.
* JSON body limits: route parsers for `/api/games` (record limit + 64 KB) and `/api/games/import` (1.5 MB + 64 KB)
  are mounted before the general 64 KB parser.
* Health: `/healthz` and `/readyz` answer only `{ok}`; diagnostics (pool stats, budgets, memory, uptime, Node,
  auth provider) are at `GET /api/admin/diagnostics` behind owner + MFA.
* Production guards in `server/src/config.ts`: with `NODE_ENV=production` the server refuses `DEV_INMEMORY`,
  `COOKIE_SECURE=false`, `ADMIN_MFA_REQUIRED=false`, an `http://` origin, placeholder secrets. Only `dist/` is served.
* Database: `server/src/db/migrations/0001_init.sql` (also in `supabase/migrations/`): schema `app` with
  `plan_presets, accounts, account_engines, renewals, sessions, presence, login_events, games, audit_log,
  site_config, schema_migrations`; RLS enabled with no policies and all privileges revoked from the API roles (the
  server credential bypasses RLS, so ownership is enforced in every query). Migrations are applied on start under an
  advisory lock.

## 4. Repository map (hosted branch)

```
index.html → src/hosted/main.tsx        hosted client (only Vite build input); local.html = research app, dev only
src/hosted/                              HostedApp, api, authStore, presence, router, hostedGameStore, hostedHistory,
                                         hostedJournal, useHostedKeyboard, hosted.css, components/{GameScreen,
                                         SubscriptionTimer, LoginScreen, StatusScreens, HistoryScreen, HReplay, AdminDashboard}
shared/                                  api.ts (wire contract), sanitise.ts (record whitelist)
server/src/                              config, log, db/{pool,repo,migrations}, auth/{sessions,csrf,rateLimit,totp,provider},
                                         access/entitlement, engine/{registry,compute,pool,worker},
                                         services/{context,accounts,login,me}, http/{middleware,routes/{auth,engine,games,
                                         presence,admin,health}}, app, index, cleanup, devStack, devSeed, cli/{migrate,bootstrapOwner}
server/test/                             harness, globalSetup (embedded PostgreSQL 18), equivalence helper, 11 test files
scripts/hosted/                          buildServer (esbuild), auditBundle, latency, quality, timeCompute, verifySupabase
e2e/                                     Playwright config + flows (desktop Chrome, Pixel 7)
deploy/aws/                              cloudformation.yaml, bootstrap.sh, deploy.sh, 52private.service, caddy.service, Caddyfile, env.example
deploy/windows/                          start.ps1, stop.ps1, status.ps1, named-tunnel.example.yml (run/ = pids, logs, live origin; git-ignored)
render.yaml · .env.example · supabase/migrations/ · .env (git-ignored, ACL-protected; production values + 2 placeholders)
docs/hosted/                             HANDOFF (status), DEPLOY (Supabase + Render + operations), AWS, WINDOWS-TUNNEL,
                                         ARCHITECTURE, DEVELOPMENT, SUMMARY-FOR-CHATGPT{,-ROUND2,-ROUND3,-ROUND4}, this README
```

Commands (run in the worktree):

```
npm run typecheck && npm run typecheck:hosted
npm run test:hosted            # vitest, embedded PostgreSQL, in-memory auth double
npm run test:e2e               # Playwright against the dev stack
npm run build:hosted           # vite build + esbuild server bundle → dist/, server/dist
npm run audit:bundle           # fails if any engine code/model/map/WASM is in dist/
npm run latency:hosted         # local HTTP latency; --base <url> for a deployment
node --env-file=server/dev.env --import tsx server/src/index.ts   # local stack without Supabase (seeded owner + demo customer)
node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts   # live auth checks; --memory for the self-check
npm run bootstrap:owner -- --username <name>                         # first owner, password printed once
```

## 5. History of the work

| round | date | commits | content |
|---|---|---|---|
| 1 | 2026-10-10 (summary 10-18) | `4522e51` | Whole product built: client, server, schema, dashboard, presence, history, tests (37), e2e, bundle audit, Render blueprint, docs. |
| 2 | 2026-10-18 | `458109c`, `ba3a6df`, `f3a5fba` | Engine C found on the research branch and integrated with hash pinning and equivalence tests; atomic device limit; `render.yaml` completed; production guards; only `dist/` served; live-auth verifier; remote latency mode; pre-search quality measurement. |
| 3 | 2026-10-18 | `b6d9862` | Diagnostics moved behind owner + MFA; expiry made read-only for history; parser order and import limits; verifier requires `signup_disabled` and counts PASS/FAIL/SKIP; AWS deployment path with cost and eligibility doc. |
| 4 | 2026-10-19 | `231d888`, `6b7e970` | Hosting on the Windows PC behind a Cloudflare Tunnel: `HOST` bind, trusted `cf-connecting-ip` / `cf-ipcountry`, `deploy/windows/{start,stop,status}.ps1`, protected `.env`, cloudflared installed, verified through a real Quick Tunnel in development mode (login record = Cloudflare-observed address + country). |
| 5 | 2026-10-20 | see `git log` | Pilot for < 5 testers: PR #8 (private `/owner/<random>` bookmark) merged; simplified dashboard (username, password + generator, engine checkboxes, hours; rename, reset, add time, enable/disable; records behind a toggle; no device-limit / revoke controls); private identity e-mails instead of a derived domain; NEW Supabase project wiring (four placeholders, old values removed); launcher sets `NODE_ENV=production`, process identity before stop, `owner.ps1`; verifier extended (anonymous sign-in, first-login once, visibility, isolation, persistence, renewal idempotency, rename, expiry, disable); client-address docs corrected. |

## 6. Evidence to date (all local, this PC: Ryzen 5 5600X, Windows 11)

| check | latest result |
|---|---|
| type checks (frontend + server/scripts) | clean |
| server suite, 11 files, 56 tests | all green across the session; one equivalence test once hit 103/104 decisions and the threshold is now bounded at ≥ 99 % (10/10 on rerun) |
| Playwright, desktop + Pixel 7 | 6/6 |
| bundle audit on `dist/` (397 KB) | pass |
| verifier self-check (`--memory`) | PASS 14 / FAIL 0 / SKIP 1 |
| local latency, engine A, 2 players, 1 worker, saturation | p50 37 ms, p95 242 ms, RSS 124 → 179 MB |
| local latency, engine A, 8 players, 2 workers | p50 136 ms, p95 421 ms, p99 1,040 ms |
| in-process compute at production budgets | mean ≈ 35 ms, p95 140 ms, max ≈ 500 ms |
| Supabase project | schema applied (11 tables), 0 accounts, advisor shows only the intentional "RLS, no policies" notices |

Not measured anywhere: Render or AWS latency and memory, concurrent-customer capacity, instance sizing. Capacity
claims must wait for a measurement on the real instance.

## 7. What is blocked and the exact remaining steps

Blocked, in every session so far, for lack of secrets: (a) live Supabase authentication run, (b) a production
start, (c) the customer workflow on a real device, (d) latency/memory under real use. Until (a)–(c) pass, the app
is not launch-ready.

**Shortest path (current plan, the PC + tunnel + Supabase project Cheatcode21, ref `laotaldvsqcmufgrrvci`, schema
applied and public values in `.env` on 2026-10-20):** fill the two remaining `PLACEHOLDER` lines in
`C:\Users\rania\Desktop\game-hosted\.env` (secret key, pooler database URL; optionally `VERIFY_IDENTITY_EMAIL`)
→ `npm run verify:supabase` must end `FAIL 0` → `.\deploy\windows\start.ps1` prints the https address →
`.\deploy\windows\owner.ps1 -Username <you> -IdentityEmail <address you control>` in the owner's own terminal
(password once + dashboard bookmark) → latency with 1/2/4 testers → phone checklist in `WINDOWS-TUNNEL.md` §10 →
results into `HANDOFF.md`. The cloud steps below stay valid for Render / AWS.

1. **Secrets via environment settings only.** Render → Environment: `APP_ORIGIN`, `SUPABASE_URL`,
   `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` (the rest comes from `render.yaml`). AWS: SSM
   SecureString `/52private/env` from `deploy/aws/env.example` plus `/52private/github_token`. Local checks: a
   git-ignored `.env` in the worktree copied from `.env.example`.
2. **Supabase dashboard.** Authentication → allow new users to sign up OFF; every provider except e-mail OFF;
   confirm e-mail OFF.
3. **Live verifier.** `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts` must end with `FAIL 0`
   and the sign-up line must say `signup_disabled`. If account creation reports an invalid e-mail, set
   `INTERNAL_IDENTITY_DOMAIN` to a subdomain of a domain the owner controls and rerun.
4. **Deploy.** Render: Blueprint on the repo, branch `hosted/52-private` (DEPLOY.md §2); the `listening` log line must
   show `engineWorkers: 1`, `cookieSecure: true`, `adminMfaRequired: true`, and `/readyz` must answer `{"ok":true}`.
   AWS: `aws cloudformation deploy` with `deploy/aws/cloudformation.yaml` (AWS.md §3); the template has been reviewed
   by hand but never run through the AWS validator.
5. **Owner bootstrap.** `npm run bootstrap:owner -- --username <name>` in the service shell → sign in → Dashboard →
   Settings → enrol the authenticator → set the Instagram handle/URL.
6. **Deployed workflow and measurement.** Create a controlled customer, run the checklist in HANDOFF.md (first-login
   activation and countdown, play/save/reload/restore, API engine restrictions, expiry with an open game, renewal,
   presence across tabs, cross-customer isolation), then
   `LATENCY_ACCOUNTS=… LATENCY_OWNER=user:pass LATENCY_OWNER_CODE=<totp> npx tsx scripts/hosted/latency.ts --base https://<site> --think 2500`,
   and paste both results into HANDOFF.md.

## 8. Costs (list prices, to be checked before provisioning)

* Render Starter web service + Supabase Free: see DEPLOY.md.
* AWS (us-east-2): `t4g.small` ≈ USD 12.3/mo (`t4g.micro` ≈ 6.1), gp3 16 GB ≈ 1.3, public IPv4 ≈ 3.65, 100 GB/mo
  outbound free, logging 0 by default → ≈ USD 17–18/mo without a domain. Domain separate (Route 53 zone 0.50/mo +
  registration, or none with the free sslip.io name). Accounts created on or after 2025-07-15 get the credit-based
  Free plan (up to USD 200 over 6 months, no charges beyond credits unless upgraded); older accounts the legacy
  12-month tier. No plan upgrade is assumed anywhere.

## 9. Known honest limitations

* Hiding the engines stops shipping them; it does not make the policy impossible to infer from many observed
  recommendations.
* Presence visibility is a client-reported hint and the dashboard says so.
* Rate limits and the engine queue are per process (one instance assumed).
* The research app's old owner records stay in its IndexedDB; migration is by manual export → import.
* No deployed numbers exist yet; every latency figure above is from this PC.
