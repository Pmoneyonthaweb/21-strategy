# 52 Private – round 2 (2026-10-18): what was done, what was verified, what is still open

Self-contained summary for another assistant. Repository: private GitHub repo `Pmoneyonthaweb/21-strategy`, branch
**`hosted/52-private`**, commits `458109c` and `ba3a6df` (on top of round 1, `4522e51`). The work is checked out in a
git worktree at `C:\Users\rania\Desktop\game-hosted`; the main checkout `C:\Users\rania\Desktop\game` stays on the
research branch `claude/affectionate-lovelace-nph8by` and was not modified. Round 1 is described in
`docs/hosted/SUMMARY-FOR-CHATGPT.md`; the authoritative status file is `docs/hosted/HANDOFF.md`.

## 1. The brief for this round

Continue the existing hosted product (do not rebuild): (1) correct the claim that engine C does not exist and
integrate it; (2) repair the deployment configuration and make production unable to run insecurely; (3) make the
login device limit atomic; (4) verify real Supabase authentication; (5) deploy to Render and test the real customer
workflow; (6) measure hosted latency on Render; (7) finish with evidence and a handoff. Never put secrets in chat.

## 2. Engine C – correction and integration (done)

* The round-1 statement "maze-lin-v2a does not exist anywhere in the repository" was true only of the commit the
  hosted branch forked from (`7955990`). The research branch added `src/strategies/generated/maze-lin-v2a.ts` on
  2026-10-06 and documents C in `maze/docs/IDENTITIES.md` (file sha256 `2432ca10…6daa`, model.json
  `06fc84e9…e1e9`) and `maze/docs/REPORT.md` Parts 5–7.
* Copied into the hosted branch without merging anything else: the model file, `maze/artifacts/models/maze-lin-v2a/
  {model.json,report.json}`, the manifest, IDENTITIES.md, the regenerated model index and the three other generated
  model files it references (maze-lin-v2b, maze-rep-v2c, maze-rep113-v2). Hashes verified identical.
* Compatibility: C is the same model class and feature set as B (103 features × 6 phases, `extractFeatures` first 103
  features, rules version `r130489e2`), loaded by the same `loadValueModel`. `server/src/engine/registry.ts` now
  builds B and C through one `validateLeafModel` (rules version + loader acceptance); a model that fails is
  unavailable, never substituted.
* `server/test/engineC.test.ts`: pins both hashes (line endings normalised, so Windows checkouts with autocrlf pass),
  checks name/featureCount/phases/rulesVersion/weight count, loader acceptance, C ≠ B, registry availability, and
  runs the server path against `createOptimalRecommender` with the same model on whole decks.
* Experimental = C + B is now assignable; `/api/me` lists them as "Premium" and "Experimental". The research verdict
  is quoted, not improved on: C − B +24.0 [−1.8, +50.2] on 5,000 fresh decks (predeclared criterion failed; B remains
  the best reported model); C − A +77 [+43, +113]. No retraining, no research benchmark.

## 3. Deployment configuration (done)

* `render.yaml` lists every variable `server/src/config.ts` requires in production – `SUPABASE_ANON_KEY` had been
  missing – and sets `ENGINE_WORKERS=1` explicitly for the Starter instance.
* `ENGINE_WORKERS` is resolved into an unambiguous thread count: `"N"` = N threads, `"0"` = inline, empty/unset =
  automatic (CPUs − 1, clamped to 1…4). The `listening` log line prints the setting, the resolved count, the auth
  provider (`supabase` vs `memory (DEV ONLY)`), cookie security, MFA requirement, identity domain and budgets.
* With `NODE_ENV=production` the server refuses to start on: `DEV_INMEMORY=1` (the only mode with the in-memory
  credential store and the seeded demo accounts), `COOKIE_SECURE=false`, `ADMIN_MFA_REQUIRED=false`, an `http://`
  `APP_ORIGIN`, a placeholder `SESSION_SECRET`, or placeholder Supabase values. Secure cookies and owner MFA are
  therefore always on in production (`server/test/config.test.ts`).
* `server/test/static.test.ts`: only `dist/` is served; `/server/src/...`, `/src/strategies/...`, `/.env`,
  `/../secret.env`, `/package.json` etc. never return file contents; missing assets are a JSON 404 (a 500 was fixed).
* `/readyz` now reports worker count/inline, queue, busy, completed, timeouts, crashes, engine availability, budgets,
  process RSS/heap and uptime.
* The existing Supabase project `52-private` (ref `xtvsbnfswyfqjrvqfbau`) was reused: it had auto-paused on the free
  plan; it was restored, and the `app` schema (11 tables, migration `0001_init.sql` recorded) is intact with zero
  accounts. Security advisor: only INFO-level "RLS enabled, no policies" notices, which are intentional (the server
  credential bypasses RLS; the API roles have every privilege revoked).

## 4. Atomic device limit (done)

`services/login.ts` now does the slow external work first (Supabase password check, owner TOTP), mints the session
token, then calls `repo.openSession`: one transaction that `SELECT … FOR UPDATE`s the account row, counts live
sessions, revokes the oldest excess (and deletes their presence rows) and inserts the new session. First-login
activation, password-reset revocation and renewals are unchanged. `server/test/deviceLimit.test.ts`: 8 simultaneous
logins with `max_sessions = 1` → exactly one usable session (activation recorded once); 6 with `max_sessions = 3` →
exactly three usable, three revoked "device limit"; no limit → all usable, reset revokes all.

## 5. Real Supabase authentication – tooling ready, NOT run

`scripts/hosted/verifySupabase.ts` runs the real server with the real `SupabaseAuthProvider` and throw-away accounts
(`zzverify…`, deleted afterwards) and reports PASS/FAIL per check: admin create user through `auth.admin.createUser`
with the configured identity domain; private username → identity mapping; correct/wrong password with identical
generic errors; first-login activation; Regular / Premium / Experimental permissions over the API; password reset +
session revocation; suspension (`ACCESS_DISABLED`); public sign-up rejection at the provider (a rate-limit error is
NOT counted as rejection); owner TOTP enrolment, verification with a computed code, and code-required login.
`--memory` runs the same checks against the in-memory double: 15 PASS, 1 SKIP (sign-up). The live run needs
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `SESSION_SECRET`, `APP_ORIGIN` in a
git-ignored `.env` – none were available to this session, so **it has not run**. The reserved-TLD rejection found in
round 1 stands; the default identity domain is `id.<host of APP_ORIGIN>`, overridable with `INTERNAL_IDENTITY_DOMAIN`.

## 6. Render deployment and the deployed customer workflow – NOT done

No Render access and no secrets in this environment. Everything needed is in place: `render.yaml`, `DEPLOY.md`
(§1 Supabase settings, §2 Render, §3 owner bootstrap, §4 customers/renewals, §7 measuring, §8 live verification), a
deployed-workflow checklist in `HANDOFF.md` (first-login activation and countdown, play/save/reload/restore, API
engine restrictions, expiry with an open game → renewal screen with records kept, renewal, presence across tabs and
after connection loss, cross-customer and admin-data isolation). Expiration behaviour already matches the original
request: an expired customer is taken out of the game to the renewal screen (`ExpiredScreen`), engine and game writes
stop, history stays readable, records are preserved.

## 7. Performance

* **Render: not measured** (no deployment). `scripts/hosted/latency.ts` gained `--base <url>` (credentials via the
  `LATENCY_ACCOUNTS` environment variable, never arguments), `--think <ms>` for human-paced players, and prints the
  server's memory from `/readyz` before and after. All hardware-speed and customer-capacity guesses were removed from
  `DEPLOY.md`; the only numbers are measurements with the machine named.
* **Effect of the missing background pre-search** (`scripts/hosted/quality.ts`, PC Ryzen 5 5600X, same decks, same
  model, same live configuration): engine A, 40 decks – pondered app path 9,090 / hosted at production budgets
  (80 ms search, 400 ms exact-endgame window) 9,141 / hosted with 1.5 s budget 9,352; hosted − app +51 [−217, +319]
  (12 wins / 9 losses / 19 ties), identical Perfect rate (87.5 %) and busts (0.15/game), 97.8 % identical moves on
  2,080 positions; deep − app +262 [−58, +583]. Engine C, 20 decks – app 9,143 / hosted 9,000 / deep 9,278;
  hosted − app −143 [−358, +73], 97.4 % identical moves. Reading: at production budgets the hosted engine is
  statistically indistinguishable from the pondered app on these decks; the pre-search's real value is depth for free,
  which the server can only buy with latency (`ENGINE_TIME_BUDGET_MS`). The engine itself was not altered.
* Local HTTP latency (round-1 table, unchanged code path): e.g. engine A, 8 saturating players on 2 workers,
  p50 136 ms / p95 421 ms / p99 1,040 ms; in-process compute at production budgets mean 36 ms, p95 140 ms, max 513 ms.

## 8. Evidence (all in the hosted worktree)

| check | result |
|---|---|
| `npm run typecheck`, `npm run typecheck:hosted` | clean |
| `npm run test:hosted` – 10 files | **50 passed, 0 failed** (218 s; real embedded PostgreSQL 18) |
| `npm run test:e2e` – Playwright, desktop + Pixel 7 | 6 passed |
| `npm run audit:bundle` on `dist/` | pass (no engine code, no maze-lin-v2a, no maps/WASM) |
| `verifySupabase.ts --memory` | 15 pass, 1 skip |
| `verifySupabase.ts` against Supabase | not run (no secrets) |
| Render deployment, deployed workflow, Render latency | not done (no access) |

The equivalence tests (A and C) require ≥ 97 % first-pass agreement between the server path and the in-process
recommender on whole decks with the same 4 s budget and 100 % after recomputing a disagreement with the memo warm
(both sides run the same function; only a time-deadline cut can differ).

## 9. Exact steps for the owner (shortest path)

1. Render → Environment: `APP_ORIGIN`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   `DATABASE_URL` (the rest comes from `render.yaml`). Locally: copy `.env.example` to `.env` in the worktree and fill
   the same values (git-ignored).
2. Supabase dashboard: Authentication → *Allow new users to sign up* OFF; every provider except e-mail OFF;
   *Confirm email* OFF.
3. `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts` → all PASS (if account creation reports an
   invalid e-mail, set `INTERNAL_IDENTITY_DOMAIN` to a subdomain of a domain you control and rerun).
4. Render → New → Blueprint on the repo, branch `hosted/52-private`, paste the secrets, deploy; the `listening` log
   line must show `engineWorkers: 1`, `cookieSecure: true`, `adminMfaRequired: true`; `GET /readyz` → `ok: true`.
5. Render Shell: `npm run bootstrap:owner -- --username <you>` → sign in → Menu → Dashboard → Settings → enrol the
   authenticator → set the Instagram handle/URL.
6. Create a controlled customer, run the deployed-workflow checklist (HANDOFF.md) and the Render latency command
   (DEPLOY.md §7); paste results into HANDOFF.md.

Until steps 3–6 have passed, the app must not be described as launch-ready.

## 10. Files touched this round

```
src/strategies/generated/{maze-lin-v2a,maze-lin-v2b,maze-rep-v2c,maze-rep113-v2,index}.ts, maze/artifacts/**, maze/docs/IDENTITIES.md
server/src/engine/registry.ts · server/src/config.ts · server/src/db/repo.ts (openSession) · server/src/services/login.ts
server/src/http/middleware.ts (404) · server/src/http/routes/health.ts · server/src/index.ts
server/test/{deviceLimit,engineC,config,static}.test.ts (new) · server/test/equivalence.ts (new) · engine/subscription tests updated
scripts/hosted/{verifySupabase,quality}.ts (new) · scripts/hosted/latency.ts · render.yaml · .env.example · docs/hosted/*
```
