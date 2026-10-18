# HANDOFF – 52 Private (hosted subscription product)

Branch `hosted/52-private`, worktree `C:\Users\rania\Desktop\game-hosted` on the PC (the main checkout `game/` stays on
the research branch). Read `ARCHITECTURE.md`, `DEPLOY.md` and `DEVELOPMENT.md` next to this. The research app under
`src/` is untouched and still runs locally (`npm run dev:local`).

Status in one line: **everything that can be verified without the Supabase secrets and a Render deployment is
implemented and passing; the live Supabase checks and the deployed-customer workflow have NOT run yet, so the app is
not launch-ready.** Section "Remaining blockers" lists exactly what is needed.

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

RESULTS_PLACEHOLDER

## Effect of the missing background pre-search (measured)

QUALITY_PLACEHOLDER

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

LATENCY_PLACEHOLDER

**Render: not measured** – no deployment exists yet. The command to run against the deployed instance is in
DEPLOY.md §7; paste its JSON output here.

## Live Supabase verification

**Not run** – the service-role key and database password are not available in this environment. The script and the
exact command are ready (DEPLOY.md §8). Facts established so far against the live project: the schema is applied,
the project was restored from its idle pause on 2026-10-18, and reserved identity TLDs are rejected by Supabase Auth
(2026-10-10 probe), hence the `id.<host>` default.

## Remaining blockers (need the owner – shortest path)

1. **Secrets, entered through environment settings** (never in chat): in Render → Environment set `APP_ORIGIN`,
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` (the rest comes from
   `render.yaml`). For the local checks put the same values in a git-ignored `.env` in the worktree (copy
   `.env.example`).
2. Supabase dashboard (no API for these): Authentication → *Allow new users to sign up* OFF, every provider except
   e-mail OFF, *Confirm email* OFF.
3. `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts` → every line PASS; if "admin account creation"
   fails with an invalid-e-mail error, set `INTERNAL_IDENTITY_DOMAIN` to a subdomain of a domain you control and rerun.
4. Render: *New → Blueprint* on the repo (`render.yaml`, branch `hosted/52-private`), paste the five secrets, deploy;
   watch for `migrations applied` and the `listening` line (shows `engineWorkers: 1`, `cookieSecure: true`,
   `adminMfaRequired: true`); `GET /readyz` must be `ok: true`.
5. From a Render Shell: `npm run bootstrap:owner -- --username <you>` → sign in → Menu → Dashboard → Settings →
   enrol the authenticator → set the Instagram handle/URL.
6. The deployed customer workflow (DEPLOY.md §4 + the checklist below) and the Render latency run
   (DEPLOY.md §7); paste the results into this file.

### Deployed workflow checklist (to be executed once deployed)

create a controlled customer (first-login activation) → the customer signs in → countdown shows 24:00:00 and the
account shows "activated" in the dashboard → play a few cards → "Saved" → reload: the board is restored → direct
API calls: the Regular account gets 403 ENGINE_FORBIDDEN for `engine_b`/`engine_c` → set the expiration to the past
while the game is open → the open tab shows "Your access has expired. DM us on Instagram to renew." on its next
contact → renew → the customer signs in again, History still lists the game → two tabs + a phone: dashboard shows
Connected (visible / background), closing one tab keeps "Connected", airplane mode turns it into "Connection lost"
after ~90 s → a second customer cannot read the first one's games (`/api/games/<id>` 404) and gets 403 on
`/api/admin/*`.

## How the owner creates customers and renews access

Dashboard → Customers → **New account**: username, plan (Regular = A, Premium = B, Experimental = C + B, Custom =
tick engines incl. Blitz), duration (Daily 24 h / Weekly 168 h / Custom hours), activation (first login or now),
optional device limit, payment reference, note, optional password → **Create** → the password is shown once with
Copy → send it over Instagram. Later: **Open** the account → **Renew** (+ Daily / Weekly / Custom; a retried click
never adds time twice), **Set expiration**, **Activate now**, tick engines → **Save engines**, **Suspend** /
**Re-enable**, **Reset password**, **Revoke** sessions. Expired customers are moved to the renewal screen and keep
their records; renewal adds time to the later of the old expiry and now.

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
