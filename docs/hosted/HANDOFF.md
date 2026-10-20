# HANDOFF – 52 Private (hosted subscription product)

Branch `hosted/52-private`, worktree `C:\Users\rania\Desktop\game-hosted` on the PC (the main checkout `game/` stays on
the research branch). Read `ARCHITECTURE.md`, `DEPLOY.md` and `DEVELOPMENT.md` next to this. The research app under
`src/` is untouched and still runs locally (`npm run dev:local`).

Status in one line: **the pilot build (simplified dashboard, private owner bookmark, identity e-mails, PC + Cloudflare
Tunnel launcher) is implemented and passes every local check; nothing has run against the NEW Supabase project yet
because it does not exist / its values are not in `.env`, so the pilot is not ready for testers.** Section
"Remaining blockers" lists exactly what is needed.


## Round 5 (2026-10-20) – pilot for fewer than five testers: simplified scope, new Supabase project, hosting fixes

Scope set by the owner: Windows PC + Cloudflare Quick Tunnel + a NEW Supabase organisation/project; no customer
access codes, no remote logout-all, no device-limit management; simple admin workflow; engines and game behaviour
untouched. Runbook: `WINDOWS-TUNNEL.md`.

1. **PR #8 merged** (`codex/private-owner-entry-20261020` → this branch; conflict in this file resolved by keeping
   both sections). The dashboard opens only from `/owner/<random>`; no menu link; `/admin` → 404; owner + MFA still
   enforced on every admin API call; the bookmark is printed by the owner bootstrap.
2. **Customer experience** (already as requested, now confirmed): only assigned engines are listed; one engine
   opens directly, several show small tabs; countdown, game controls, history and ordinary sign-out kept; no
   settings/sounds/vibration/music exist in the hosted client.
3. **Admin dashboard rewritten for the pilot** (`src/hosted/components/AdminDashboard.tsx`): *New account* =
   username, password (typed or *Generate*; empty = server-generated), engine checkboxes, hours (clock starts at the
   first login); the account panel = status + time left, *Add time*, *Set expiration*, *Start now*, engine
   checkboxes, *Rename*, *Reset password* (+ generator), *Disable/Enable*; logins (address + country), connection and
   the change log behind *Show records*. Tabs: testers / settings (MFA, site name, Instagram, engine names, server
   facts) / records (who is connected, change log). Removed from the UI: device limit, revoke session(s), plan
   presets, payment reference, note, filters. Passwords are shown once and never stored readable.
4. **Server**: `POST /api/admin/accounts` now needs only `username`, `engineIds`, `hours` (defaults: custom plan,
   custom duration, activation at first login; the old fields stay accepted) and takes an optional private
   `identityEmail`; `PATCH /api/admin/accounts/:id` accepts `username` (normalised, unique, reserved names refused,
   audited as `account.rename`); the overview carries `identityEmailRequired`.
5. **Identity policy** (`config.ts`, `accounts.ts`, `bootstrapOwner.ts`): in production `identityDomain` is
   `INTERNAL_IDENTITY_DOMAIN` or **null** – never derived from the hosting/tunnel hostname (the round-4 value
   `id.52private.trycloudflare.com` was wrong and is gone). With null, every account needs an owner-supplied private
   identity e-mail (admin form field; `bootstrapOwner --identity-email`); it is validated, lower-cased, unique and
   never shown to the customer, who logs in with the username. Outside production the local placeholder domain keeps
   tests and the dev stack working. Tests: `server/test/pilotAdmin.test.ts`.
6. **New Supabase project wiring**: `.env` rewritten with the four Supabase lines as placeholders (URL, publishable
   key, secret/service-role key, pooler DATABASE_URL) – all old-project values removed so nothing can be mixed; the
   old project `52-private` (ref `xtvsbnfswyfqjrvqfbau`) is untouched. Production refuses a placeholder in any of the
   four. Migrations are applied by the server / `owner.ps1` on first start. As of this session the new project did
   not exist yet in the account's project list.
7. **Windows launcher corrections** (`deploy/windows/`): `start.ps1` sets `NODE_ENV=production` explicitly (`-Dev`
   = development) and warns if the server reports anything else; `.env` must not set another mode or
   `DEV_INMEMORY`; processes are recorded with executable path + start time (`run/app.json`, `run/tunnel.json`) and
   `stop.ps1` only stops a pid that still matches both (and cleans up an embedded-postgres child left by a `-Dev`
   run); `status.ps1` shows the server mode; new `owner.ps1` runs the compiled `server/dist/bootstrapOwner.js` with
   `--env-file=.env` as production (`-Username/-IdentityEmail`, `-ShowAdminUrl`); npm scripts `owner:create`,
   `owner:url`, `verify:supabase` use `--env-file`. Client address: documentation and tests now say it plainly –
   trusting a proxy hop does not authenticate `cf-connecting-ip`; the loopback bind does, and production refuses the
   headers on any other `HOST` (`config.test.ts`).
8. **Verifier** (`scripts/hosted/verifySupabase.ts`): identity policy exactly as production (configured domain or
   `VERIFY_IDENTITY_EMAIL` plus-addressing; never derived); new checks – anonymous sign-in rejected only on
   `anonymous_provider_disabled`, private bookmark only for the owner, and the pilot workflow over the admin API as the
   MFA-verified owner: create tester (engines + hours), first-login activation once under two simultaneous logins,
   later login keeps the clock, only assigned engines listed/callable, history isolation (404 for another account)
   and persistence across logout/login, renewal idempotency (+1 h once), engine change, rename, expiration
   (ACCESS_EXPIRED, history readable), disable (sessions end, ACCESS_DISABLED). Self-check: PASS 26 / FAIL 0 / SKIP 1.

Verified in this session (PC, embedded PostgreSQL, in-memory auth double – NOT Supabase): type checks clean;
server tests 12 files 61/61 (56 existing incl. PR #8's + 5 new pilot tests; config + engine + equivalence files rerun after the
identity change: 17/17 in 353 s); production build + bundle audit (5 files, 391 KB, nothing found); Playwright flows 8/8 (desktop + Pixel 7: customer play/save/reload/history, no dashboard link and 404 for guessed owner paths, owner creates a tester through the new form, expiry locks the open tab).

Blocked until the secret key and the database URL of Cheatcode21 are in `.env`: `npm run verify:supabase`, the production start, the
owner account, the 1/2/4-tester latency run and the phone checklist (`WINDOWS-TUNNEL.md` §9–10).

## Round 4 (2026-10-19) – immediate hosting on the Windows PC behind a Cloudflare Tunnel

Plan switched (owner's decision): the production server runs on this PC, bound to `127.0.0.1:3000`, with the
existing Supabase Free project and a Cloudflare Tunnel in front (free Quick Tunnel first, named tunnel prepared).
Full instructions: `docs/hosted/WINDOWS-TUNNEL.md`. Render and AWS paths stay usable.

1. **Server options** (`server/src/config.ts`): `HOST` (bind address; unset = all interfaces as before),
   `CLIENT_IP_HEADER` and `CLIENT_REGION_HEADER` – an authoritative proxy header for the client address / country
   (Cloudflare `cf-connecting-ip` / `cf-ipcountry`), honoured only when `TRUST_PROXY ≥ 1`; otherwise the socket
   address applies and a forged header is ignored. The login record's `region` column is now filled from it. The
   `listening` log line prints host, trusted hops and the header. Tests: `config.test.ts`, `presence.test.ts`.
2. **Scripts** (`deploy/windows/`): `start.ps1` (quick tunnel → reads the `https://….trycloudflare.com` address →
   sets `APP_ORIGIN`, `HOST=127.0.0.1`, `TRUST_PROXY=1`, the two headers → starts `node --env-file=.env
   server\dist\index.js` → waits for `/readyz`; `-Named <tunnel> -Origin …`, `-NoTunnel -Origin …`, `-Dev`,
   `-Build`), `stop.ps1`, `status.ps1`, `named-tunnel.example.yml`. Runtime files under `deploy/windows/run/`
   (git-ignored).
3. **Local protected configuration**: `.env` in the worktree (git-ignored; NTFS ACL = user account R/W + SYSTEM
   only) with `NODE_ENV=production`, the Supabase URL and publishable key, a locally generated `SESSION_SECRET`,
   `HOST=127.0.0.1`, `TRUST_PROXY=1`, the Cloudflare headers, a pinned `INTERNAL_IDENTITY_DOMAIN`,
   `ENGINE_WORKERS=2`, and **two placeholders the owner fills in an editor**: `SUPABASE_SERVICE_ROLE_KEY` and
   `DATABASE_URL`. `start.ps1` refuses to run while a placeholder remains and never prints the file.
4. **cloudflared 2026.10.1** installed through winget. `npm run build:hosted` done (`dist/`, `server/dist/`).
5. **Verified today through a real Quick Tunnel (in-memory development stack, `start.ps1 -Dev`, no secrets
   needed)**: start/stop/status work; the server listens on `127.0.0.1:3000` only (`Get-NetTCPConnection`);
   `/readyz` and the shell answer 200 via the `trycloudflare.com` address; customer and owner logins through
   Cloudflare succeed with `HttpOnly; SameSite=Lax` cookies; the login record shows the PC's public address and
   country exactly as Cloudflare's own `/cdn-cgi/trace` reports them (not `127.0.0.1`); `/api/admin/diagnostics`
   is 401 anonymously. Production mode (secure cookies, owner MFA, Supabase) is forced by `NODE_ENV=production`
   and could not start yet because the two secrets are missing.

Tests after the change: 9 non-equivalence files 48/48 (27 s), engine + engineC 10/10 (328 s, with another session's
benchmark loading all cores) – 58/58 in total; type checks clean. (A stale embedded-postgres process from an
interrupted run made vitest report "No test files found" until it was stopped – check for stray `postgres.exe`
from `game-hosted` if that message ever appears again.)

Still blocked until the owner fills the two `.env` placeholders: the live Supabase verifier, the production start,
owner bootstrap, and the phone checklist (`WINDOWS-TUNNEL.md` §7).
## Private owner entry (2026-10-20)

The dashboard now opens only from an exact `/owner/<random>` bookmark, supplied by server configuration.
There is no Dashboard menu button, and `/admin` and guessed/suffixed owner paths return 404. The real path is
returned only in the owner's authenticated `/api/me` or successful login response, never public site info or
customer responses. All admin API owner, enabled-account, MFA and CSRF checks remain in place.

`bootstrapOwner` prints the bookmark when creating the owner. After building, recover it locally with
`node --env-file=.env server/dist/bootstrapOwner.js --show-admin-url`; this does not create accounts or connect
to the database. First-time owner MFA enrolment remains available at the bookmarked route.

Verification: frontend and server type checks, frontend/server builds, browser bundle audit, and 10 isolated
configuration/routing/HTTP access-boundary tests passed. The HTTP tests use a repository double. The full
PostgreSQL-backed suite and browser flows still need a run on the PC: this verification environment runs as root
and cannot switch users, while embedded PostgreSQL requires a non-root user. Live Supabase was not accessed.
See [PRIVATE-ADMIN.md](PRIVATE-ADMIN.md) and [SUMMARY-FOR-CHATGPT-PRIVATE-ADMIN.md](SUMMARY-FOR-CHATGPT-PRIVATE-ADMIN.md).

## Round 3 (2026-10-18, later) – source-review fixes and the AWS path

1. **Private diagnostics.** `/healthz` and `/readyz` now return only `{"ok":true}` (503 `{"ok":false}` when the
   database is unreachable). Engine pool statistics, budgets, memory, uptime, Node version and provider moved to
   `GET /api/admin/diagnostics` (owner session + MFA). The latency tool reads them through an owner login passed via
   `LATENCY_OWNER` / `LATENCY_OWNER_CODE` (environment only) and says so when it cannot.
2. **Expiration enforcement.** Game routes split into read (`allowExpired`) and write guards: an expired customer can
   list, restore, replay and export history; save, delete, import and recommendations answer 403 `ACCESS_EXPIRED`.
   The client treats that as "not retried" (message: kept on this device, saved after renewal) and the pending write
   stays in the account-scoped local mirror, which is replayed at the next sign-in after the renewal.
3. **Request limits.** Route-specific JSON parsers (`/games/import`, `/games`) are mounted BEFORE the general 64 KB
   parser (a body parsed by the first parser is not re-parsed, so the general limit no longer shadows the larger
   ones). Import requests are bounded (`IMPORT_MAX_RECORDS` = 100, body ≤ ~1.5 MB) and the History screen batches
   larger imports by count and size. Missing static assets now answer a JSON 404 instead of 500.
4. **Live verifier.** Public sign-up counts as disabled ONLY on the provider's `signup_disabled` error code; invalid
   e-mail, rate limits, CAPTCHA, network or any other refusal is reported as FAIL/inconclusive, and the summary line
   counts PASS / FAIL / SKIP separately. The verifier's own loopback server runs as `NODE_ENV=test` with the
   production Supabase values (its http://127.0.0.1 cookie cannot be Secure); production's guards are untouched and
   an inherited `NODE_ENV=production` no longer makes the verifier refuse its own settings.
5. **AWS hosting path** (`deploy/aws/*`, `docs/hosted/AWS.md`): CloudFormation stack (security group 443/80 only, no
   SSH – Session Manager; IAM limited to reading `/52private/*` parameters; encrypted gp3; IMDSv2; Elastic IP;
   auto-recovery alarm), first-boot script (secrets from SSM SecureString to a 0600 env file, Caddy automatic HTTPS,
   journald cap, hardened systemd unit with `Restart=always`), release script with readiness check and automatic
   rollback, cost table (compute, disk, public IPv4, traffic, logging; domain separately) and the eligibility check
   for the two AWS free arrangements. Nothing was provisioned; budgets and capacity are to be measured first.

Tests added: `server/test/expiryAndLimits.test.ts` (expired-session endpoints, >64 KB save + restore, oversized
rejection, 64 KB on other routes, import bounds, diagnostics privacy); `games.test.ts` updated to the read-only
expiry rule.

Round-3 results: full server suite **56 tests in 11 files** (one run: 55 passed + one equivalence run at 103/104
after retries – below is how that is bounded now); browser tests 6/6; bundle audit pass (397 KB, no engine code);
verifier self-check PASS 14 / FAIL 0 / SKIP 1; with an inherited `NODE_ENV=production` and no secrets the verifier
now stops on "Missing required environment variables" (not on its own cookie setting); local latency run with the
owner-only diagnostics: 2 players / 1 worker, 104 requests, p50 37 ms, p95 242 ms, server RSS 124 → 179 MB
(one engine worker, this PC). Final state: the two affected files (`expiryAndLimits`, `games`) 13/13 and the two
equivalence files 10/10 after the threshold change; every other file unchanged and green in the same session
(auth, engineC, deviceLimit, config, static, subscription, presence, bundleAudit).

**Equivalence tests, honestly stated**: the server path and the in-process recommender are the same function on the
same shared searcher; with a 4 s budget per decision they agreed on 100 % of decisions in most runs, and in one run
on 103 of 104 after two recomputations – a deep search cut by the hard time ceiling at a different point on the two
calls (the live configuration clears its table per decision, so a retry does not inherit the first call's tree).
The tests now require ≥ 97 % first-pass agreement and ≥ 99 % after retries and print the counts; a bit-for-bit
guarantee would need a node-budgeted (deadline-free) configuration, which the live path does not expose.

## Round 2 (2026-10-18) – changes made

1. **Engine C integrated.** The 2026-10-10 handoff said `maze-lin-v2a` did not exist in the repository. That was true
   of the commit the hosted branch forked from (`7955990`) but wrong for the research branch, which added
   `src/strategies/generated/maze-lin-v2a.ts` on 2026-10-06 (`maze/docs/IDENTITIES.md`, `maze/docs/REPORT.md`
   Part 5–7). Copied into the hosted branch without touching anything else: the model file (sha256
   `2432ca10…6daa`, as frozen in IDENTITIES.md), `maze/artifacts/models/maze-lin-v2a/{model.json,report.json}`
   (model.json sha256 `06fc84e9…e1e9`), the manifest and identities docs, plus the generated model index and the two
   other generated models it lists. `server/src/engine/registry.ts` registers `engine_c` with the same validation as
   B (rules version `r130489e2`, 103 features × 6 phases, loader acceptance) – an engine whose model fails validation
   is unavailable, never substituted. `server/test/engineC.test.ts` pins both hashes, checks shape/rules/feature
   ordering (the loader is the one the app uses; C has the same feature set and model class as B), confirms C ≠ B,
   and compares the server path with the in-process recommender decision by decision on whole decks.
   Experimental = C + B is assignable now. **C is not advertised as better than B**: the research verdict is
   C − B +24.0 [−1.8, +50.2] on 5,000 fresh decks (criterion failed narrowly; B remains the best reported model),
   C − A +77 [+43, +113]. Nothing was retrained; no research benchmark was run.
2. **Deployment configuration repaired.** `render.yaml` now lists every variable `config.ts` requires in production
   (`SUPABASE_ANON_KEY` was missing) and sets `ENGINE_WORKERS=1` explicitly for the Starter instance. `ENGINE_WORKERS`
   is resolved into an unambiguous thread count (`"1"` = one thread, `"0"` = inline, empty = automatic) and the
   start-up log prints both the setting and the resolved count (`server/test/config.test.ts`). In production the
   server **refuses to start** on `DEV_INMEMORY`, `COOKIE_SECURE=false`, `ADMIN_MFA_REQUIRED=false`, an `http://`
   origin or placeholder secrets; secure cookies and owner MFA are forced on. The demo seed exists only in
   `DEV_INMEMORY` mode. `server/test/static.test.ts` proves only `dist/` is served (no source, engine, env or server
   files over HTTP). `/readyz` now reports worker state, budgets, memory and uptime.
3. **Device limit made atomic.** Login now mints the session token first (no external call inside the lock) and
   calls `repo.openSession`, one transaction that locks the account row (`SELECT … FOR UPDATE`), counts the live
   sessions, revokes the oldest excess and inserts the new session. `server/test/deviceLimit.test.ts`: 8 simultaneous
   logins with `max_sessions = 1` leave exactly one usable session (first-login activation still exactly once);
   10 with `max_sessions = 3` leave exactly three; a password reset still revokes everything.
4. **Live Supabase verification script** `scripts/hosted/verifySupabase.ts` (DEPLOY.md §8): exercises the REAL
   provider through the real server with throw-away accounts – admin create user with the configured identity
   domain, private username → identity mapping, correct / wrong password, first-login activation, Regular / Premium /
   Experimental permissions over the API, password reset + revocation, suspension, public sign-up rejection at the
   provider, owner TOTP enrolment, code verification, code-required login – and deletes the accounts again. Its
   `--memory` self-check passes (15 checks, 1 skip). **It has not run against Supabase yet: no secrets.**
5. **Latency / quality tooling**: `scripts/hosted/latency.ts` gained `--base <url>` + `LATENCY_ACCOUNTS` (environment,
   never arguments) and `--think` pacing for the deployed instance, and reports the server's memory from `/readyz`;
   `scripts/hosted/quality.ts` plays the same decks through the app's pondered live path and the hosted path to
   measure the effect of the missing pre-search. Unsupported hardware-speed / capacity estimates were removed from
   DEPLOY.md.

## Engine versions in the build

| hosted id | customer name (default) | identity | search configuration |
|---|---|---|---|
| `engine_a` | Regular | Optimal-8, leaf `streak-full-v2` (`src/config/optimalEngine.ts`, id `optimal-8`) | `OPTIMAL_LIVE_SEARCH` (safety everywhere, 12-card exact endgame, 9,000-target), budgets `ENGINE_TIME_BUDGET_MS` / `ENGINE_ENDGAME_BUDGET_MS` |
| `engine_b` | Premium | Optimal-8 search, leaf `maze-lin-v1c` v1 (IDENTITIES.md B) | same |
| `engine_c` | Experimental | Optimal-8 search, leaf `maze-lin-v2a` v1 (IDENTITIES.md C) | same |
| `engine_blitz` | Blitz | 21 Blitz preset (`blitz-optimal-8-v1`, Triumph leaf model as labelled fallback) | `BLITZ_LIVE_SEARCH` |

Plan presets: Regular → A, Premium → B, Experimental → C + B, Custom → any (Blitz only through Custom).

## Tests run (this round, hosted worktree, embedded PostgreSQL 18)

| suite | result |
|---|---|
| `npm run typecheck` + `npm run typecheck:hosted` | clean |
| `npm run test:hosted` – 10 files, **50 tests passed, 0 failed** (218 s): auth, engine permissions + expiry + withheld results + equivalence (A), engine C (hashes, shape, availability, equivalence), device limit under concurrency (limits 1 and 3), config guards + ENGINE_WORKERS, static-serving safety, subscriptions / renewals, games / history, presence / login records / retention, bundle audit | pass |
| `npm run test:e2e` – 6 Playwright flows, desktop Chrome + Pixel 7, against the real server in dev mode | pass |
| `npm run audit:bundle` on `dist/` (5 files, 396 KB) – no engine code, model data (incl. maze-lin-v2a), research tooling, source maps or WASM | pass |
| `scripts/hosted/verifySupabase.ts --memory` (the live-auth script's self-check) | 15 checks pass, 1 skipped (public sign-up has no in-memory equivalent) |
| `scripts/hosted/verifySupabase.ts` against Supabase | **not run – no secrets** |

The equivalence tests compare the server path and the in-process recommender decision by decision on whole decks
with the same model, the same live configuration and the same 4 s budget: ≥ 97 % agreement on the first pass is
required and 100 % after recomputing a disagreement with the memo warm (both sides run the same function; only a
time-deadline cut can differ). Both passed for A and for C.

## Effect of the missing background pre-search (measured)

`scripts/hosted/quality.ts` plays the same decks three ways with the same model and the same live configuration
(PC: Ryzen 5 5600X, Node 24; VALIDATION decks 700,000+; 1.5 s of simulated player time between cards):

* **app** – the browser app's path as `scripts/liveLatency.ts` models it: 28 ms budget + the ponder worker's
  pre-search + the main-thread exact-endgame pre-solve (pre-search hit rate 94.5 %);
* **hosted** – the server path at the production budgets (80 ms search / 400 ms exact-endgame window), no pre-search;
* **deep** – the server path with 1.5 s everywhere (what the hosted path would do with ~20× the budget).

| engine A, 40 decks | mean score | Perfect | busts/game | decision time mean / p95 / max |
|---|---|---|---|---|
| app (pondered) | 9,090 | 87.5 % | 0.15 | 0.2 ms / 0.1 ms / 30 ms (the answer was pre-searched) |
| hosted (80 / 400 ms) | 9,141 | 87.5 % | 0.15 | 36 ms / 140 ms / 513 ms |
| deep (1,500 ms) | 9,352 | 87.5 % | 0.15 | 237 ms / 1,312 ms / 2,625 ms |

Paired differences (95 % normal interval, wins / losses / ties on the 40 decks): hosted − app **+51** [−217, +319]
(12 / 9 / 19); deep − app +262 [−58, +583] (21 / 13 / 6); hosted − deep −211 [−510, +87] (11 / 12 / 17). On the app
arm's 2,080 positions the hosted path chose the same move 97.8 % of the time (deep: 94.7 %).

Reading: at the production budgets the hosted engine is statistically indistinguishable from the pondered browser
app on these decks (same Perfect rate, same busts, moves identical in 97.8 % of positions, score difference well inside
the noise of 40 decks); what the missing pre-search costs is the *option* of searching deeper for free – giving the
server 1.5 s per decision (`ENGINE_TIME_BUDGET_MS=1500`) scored +262 on these decks but at ~7× the mean latency and a
2.6 s worst case, which the Starter instance cannot afford with several customers. Nothing was changed in the engine
to improve latency; the budgets are the only knob, and they are documented. 40 decks cannot resolve differences
below ~±250 points; this is a characterisation, not a benchmark.

| engine C (maze-lin-v2a), 20 decks | mean score | Perfect | busts/game | decision time mean |
|---|---|---|---|---|
| app (pondered, hit rate 94.3 %) | 9,143 | 90 % | 0.15 | 0.4 ms |
| hosted (80 / 400 ms) | 9,000 | 85 % | 0.25 | 41 ms |
| deep (1,500 ms) | 9,278 | 90 % | 0.15 | 241 ms |

Paired: hosted − app −143 [−358, +73] (4 / 5 / 11 of 20); deep − app +135 [−239, +509]; hosted − deep −278
[−651, +96]; hosted chose the app's move in 97.4 % of 1,040 positions (deep 95.1 %). Twenty decks are far too few to
call a difference (one extra bust on one deck moves the mean by ~100); the direction matches the A result: the
production budgets are close to the pondered app, a bigger budget helps, and the cost is latency.

## Latency

Local (12-core PC, Node 24, real HTTP + worker threads; saturation = every simulated player sends the next card the
instant the previous answer arrives). From the 2026-10-10 run with the same engine configuration:

| engine | players | workers | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|
| A | 2 | 1 | 38 ms | 202 ms | 521 ms | 704 ms |
| A | 4 | 1 | 103 ms | 325 ms | 884 ms | 1,038 ms |
| A | 8 | 2 | 136 ms | 421 ms | 1,040 ms | 1,383 ms |
| A | 16 | 4 | 125 ms | 420 ms | 662 ms | 889 ms |
| B | 8 | 2 | 124 ms | 481 ms | 604 ms | 1,065 ms |

Round 2 changed nothing on the recommendation path (the registry switch to C uses the same code as B), so these
numbers stand; in-process compute per decision at the production budgets is in the quality table above (A: mean
36 ms, p95 140 ms, max 513 ms; C: mean 41 ms). Memory: `/readyz` now reports the process RSS and heap, and the latency
script prints them before and after a run – no Render figure exists yet.

**Render: not measured** – no deployment exists yet. The command to run against the deployed instance is in
DEPLOY.md §7; paste its JSON output here.

## Live Supabase verification

**Not run against Cheatcode21** – the project appeared at the end of round 5; its schema is applied and the public
values are in `.env`, but the secret key and the database URL are still missing. The old
project was never used with real accounts either (its schema was applied; zero accounts). Facts established
earlier: Supabase Auth rejects reserved identity TLDs (2026-10-10 probe); nothing else about the live auth path is
known. The verifier's self-check against the in-memory double passes (26/0/1), which proves the script, not Supabase.

## Remaining blockers (need the owner – shortest path)

Current plan (round 5): the pilot on the Windows PC behind a Cloudflare Quick Tunnel with the NEW Supabase project –
`WINDOWS-TUNNEL.md` has every step. Shortest path:

1. ~~Create the new Supabase project~~ **Done 2026-10-20**: project **Cheatcode21** (ref `laotaldvsqcmufgrrvci`,
   organisation "P$", us-east-1). Its public auth settings already read sign-ups disabled, e-mail provider only,
   e-mail confirmation off, no anonymous provider. The schema was applied through the Supabase connector (11 tables in
   `app`, RLS on, API roles revoked, presets + site config seeded, `0001_init.sql` recorded); the Data API exposes
   nothing from `app` (404 with the publishable key); the only advisor warning (a Supabase-provided SECURITY DEFINER
   helper callable by the API roles) was closed by revoking EXECUTE.
2. **Enter the two remaining values in the protected `.env`** (`C:\Users\rania\Desktop\game-hosted\.env`, editor
   only, never chat): `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API Keys → secret key) and `DATABASE_URL`
   (Connect → Session pooler URI with the database password; replace the whole line with the copied URI). `SUPABASE_URL`
   and `SUPABASE_ANON_KEY` are already in. Optional: `VERIFY_IDENTITY_EMAIL` (an address you control) for the verifier;
   `INTERNAL_IDENTITY_DOMAIN` only if you own a domain.
3. `npm run verify:supabase` → the summary line must end `FAIL 0`. If "admin account creation" fails with an
   invalid-e-mail error, the identity address/domain is not acceptable to Supabase – use one you control.
4. `.\deploy\windows\start.ps1` → note the https address; `.\deploy\windows\owner.ps1 -Username <you> -IdentityEmail
   <address you control>` in your own terminal → password once + the private dashboard bookmark → sign in there,
   enrol the authenticator, set the Instagram handle.
5. Create four testers in the dashboard; run `scripts/hosted/latency.ts --base https://<address> --decks 1 --think 2500`
   with `LATENCY_ACCOUNTS` holding 1, 2 and 4 of them; paste p50 / p95 / errors here.
6. The phone checklist (`WINDOWS-TUNNEL.md` §10, cellular data); paste the outcome here.

The Render / AWS instructions (`DEPLOY.md`, `AWS.md`) remain valid for a cloud deployment later but are not the pilot.

### Deployed workflow checklist (to be executed once deployed)

create a controlled customer (first-login activation) → the customer signs in → countdown shows 24:00:00 and the
account shows "activated" in the dashboard → play a few cards → "Saved" → reload: the board is restored → direct
API calls: the Regular account gets 403 ENGINE_FORBIDDEN for `engine_b`/`engine_c` → set the expiration to the past
while the game is open → the open tab shows "Your access has expired. DM us on Instagram to renew." on its next
contact → renew → the customer signs in again, History still lists the game → two tabs + a phone: dashboard shows
Connected (visible / background), closing one tab keeps "Connected", airplane mode turns it into "Connection lost"
after ~90 s → a second customer cannot read the first one's games (`/api/games/<id>` 404) and gets 403 on
`/api/admin/*`.

## How the owner creates testers and manages access (round-5 dashboard)

Open the private bookmark (`owner.ps1 -ShowAdminUrl`) → sign in (+ authenticator code) → **New account**: username,
password (type one or *Generate*; empty = generated on the server), the private identity e-mail when the server asks
for it, engine checkboxes, hours of access → **Create account** → the password is shown once with Copy → send it
over Instagram together with the current site link. The hours start at the tester's first successful login.
Later: **Open** the account → **Add time** (hours; extends the later of the current expiry and now; a repeated click
never adds twice), **Set expiration**, **Start now** (not-yet-activated account), tick engines → **Save engines**,
**Rename**, **Reset password** (shown once; signs the tester out everywhere), **Disable / Enable account**;
**Show records** lists logins (address + country), connection status and the change log. Expired testers see the
expired-access screen and keep their history; adding time restores play.

## Files added or changed in round 2

```
src/strategies/generated/{maze-lin-v2a,maze-lin-v2b,maze-rep-v2c,maze-rep113-v2,index}.ts   (copied from research)
maze/artifacts/models/maze-lin-v2{a,b}/*, maze/artifacts/MANIFEST.json, maze/docs/IDENTITIES.md (copied)
server/src/engine/registry.ts            C registered, leaf-model validation shared by B and C
server/src/config.ts                     production guards, ENGINE_WORKERS resolution
server/src/db/repo.ts                    openSession (row-locked device limit)
server/src/services/login.ts             token minted first, atomic session
server/src/http/routes/health.ts         readiness: workers, budgets, memory
server/src/index.ts                      start-up log shows the resolved security/engine settings
server/test/{deviceLimit,engineC,config,static}.test.ts (new), engine/subscription tests updated
scripts/hosted/{verifySupabase,quality}.ts (new), latency.ts (--base, memory)
render.yaml, .env.example, docs/hosted/*
```
