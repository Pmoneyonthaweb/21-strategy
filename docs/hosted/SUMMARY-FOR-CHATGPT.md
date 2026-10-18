# 52 Private – what was built (summary for another assistant)

Context for a second opinion or follow-up work. Written 2026-10-18 by Claude after the build session of 2026-10-10.
Repository: private GitHub repo `Pmoneyonthaweb/21-strategy`. The work is on branch **`hosted/52-private`**
(commit `4522e51`), branched from the research branch `claude/affectionate-lovelace-nph8by`. The research app on
`main` / the research branch is untouched.

## 1. The task

Turn an existing local-first React/TypeScript/Vite strategy companion for a four-column "21" card game (engines ran in
the browser) into a private, hosted subscription product: username/password login with no public registration,
accounts created by hand by the owner after an Instagram DM, daily/weekly/custom access with a countdown, engines
executed only on the server and never shipped to browsers, per-account durable game history, an owner dashboard with
presence and login records, Supabase for auth and data, one Render web service, tests, and deployment docs.

## 2. Engine identities (verified, not assumed)

| | what it is in the repo | hosted id | result |
|---|---|---|---|
| A | Optimal-8 search + leaf model `streak-full-v2` | `engine_a` | available |
| B | Optimal-8 search + leaf model `maze-lin-v1c` ("maze knowledge engine") | `engine_b` | available |
| C | `maze-lin-v2a` (Optimal-8 search + round-2 refit of B) | `engine_c` | available since 2026-10-18. Correction: the 2026-10-10 summary said C "does not exist anywhere in the repository" – that was true of the commit the hosted branch forked from (`7955990`), but the research branch `claude/affectionate-lovelace-nph8by` added `src/strategies/generated/maze-lin-v2a.ts` on 2026-10-06 and documents it in `maze/docs/IDENTITIES.md`. The model file (sha256 `2432ca10…6daa`), `model.json`, the manifest entry and the identities doc were copied over; the server validates rules version + shape at start-up and the test suite pins the hash and compares the server path with the in-process recommender decision by decision. Research verdict (REPORT Part 7): C − B +24.0 [−1.8, +50.2] on 5,000 decks – **not proven better than B**; C − A +77 [+43, +113]. Experimental = C + B. |
| – | 21 Blitz preset of Optimal-8 | `engine_blitz` | available, Custom plans only (a different game) |

No model was retrained, no strategy parameter changed, no research benchmark run.

## 3. Architecture

```
browser (src/hosted, React)  --HTTPS, cookie session, JSON-->  Render web service (server/, Express 5 + TS)
   game rules + board only                                      worker-thread engine pool (src/engine/* + models)
   NO engine code (audited)                                     --pg--> Supabase Postgres (schema `app`)
                                                                --supabase-js--> Supabase Auth (passwords, owner TOTP)
```

* `shared/api.ts` is the wire contract. A recommendation on the wire is only
  `{ action, column, holdColumn, busts, recovery, requestId, revision, serverNow }` – no values, alternatives,
  reasons, depth or model names.
* `server/src/engine/registry.ts` is the only mapping from an engine id to code/model/config (no dynamic module
  paths). `compute.ts` rebuilds a legal game state from the DTO and runs the app's own `createOptimalRecommender`
  (Optimal search + safety rule + V1 fallback) with the app's live search configuration; `pool.ts` runs it in
  `worker_threads` with a queue, a per-account in-flight cap and a timeout (a stuck worker is replaced).
* Every engine request checks: live session → account enabled → subscription active (DB clock) → engine granted and
  available → request shape and position legality → compute → **re-check** session/account/subscription/grant before
  answering (a result computed for an account that expired or was signed out meanwhile is withheld).
* Sessions: cookie `<session id>.<secret>` (HttpOnly, Secure in prod, SameSite=Lax); only HMAC(SESSION_SECRET,
  secret) is stored; idle (7 d sliding) + absolute (30 d) expiry; revocation; optional per-account device limit (tabs
  of one browser share one session). Supabase JWTs are never given to the browser and never stored.
* Username → identity: `app.accounts.username` → opaque Supabase identity e-mail `<random>@<identity domain>`,
  looked up only on the server; identical generic error for unknown user / wrong password, with a dummy password
  check for unknown users to equalise timing. Login rate limits per IP (generous) and per username (tight), never a
  permanent block.
* Owner role comes from the database row only (`role = 'owner'`), never from the browser or user metadata. The first
  owner is created by `npm run bootstrap:owner` (prints a generated password once). MFA = Supabase TOTP factor;
  `ADMIN_MFA_REQUIRED=true` (production default) locks every admin route until a verified factor exists; MFA calls
  re-verify the password so the server keeps no provider tokens.
* CSRF: custom header `X-Requested-With: 52private` + Origin/Referer must equal `APP_ORIGIN` + `Sec-Fetch-Site`
  must be same-origin/none (the presence "leave" beacon skips only the header). CSP, nosniff, no-referrer, HSTS in
  prod, `Cache-Control: no-store` on `/api`, JSON size limits, parameterised SQL everywhere.

## 4. Subscriptions

* Daily = exactly 24 h, Weekly = exactly 168 h, Custom = hours or an explicit timestamp.
* Activation on the first successful login (default; a single conditional `UPDATE … WHERE activated_at IS NULL`, so
  simultaneous logins can never start or reset it twice) or immediately at creation.
* Renewal = `max(expires_at, now) + hours` under the row lock, keyed by a client-generated idempotency key
  (`app.renewals.idempotency_key UNIQUE`): a retried request returns `applied: false` and changes nothing.
  Not-yet-activated accounts get the hours added to their pending grant. Suspension (`enabled = false`) is orthogonal
  and is never undone by a renewal.
* The red `HHH:MM:SS` countdown (parts labelled Hours / Minutes / Seconds) runs on the server clock: every response
  carries `serverNow`, the client stores the offset, and reaching zero only triggers a re-read of `/api/me`. The
  server enforces expiry on every protected request regardless of the device clock or an already-open tab. Expired:
  engine requests refused, game locked, "Your access has expired. DM us on Instagram to renew.", account and history
  kept (history stays readable).

## 5. Engine privacy

* `index.html` → `src/hosted/main.tsx` is the only Vite build input; the research app moved to `local.html`
  (dev server only, `npm run dev:local`). The hosted client imports only rules/board code from `src/`.
* `scripts/hosted/auditBundle.ts` (also a test) scans `dist/` for model names, the value-model loader, search /
  endgame / feature / heuristic code, ponder and research tooling, numeric weight tables, source maps and WASM.
  Result: 5 files, 396 KB, nothing found. Source maps are off.
* The service worker caches only hashed `/assets/*` and the static shell; never `/api/*`.
* Records a client sends are sanitised on the server (`shared/sanitise.ts`): moves, events, scores and journal
  survive; every telemetry/value/alternative/reason field is nulled; `modelName`/`searchConfig` are nulled; the
  stored engine label is the configured customer-facing name.
* Honest note: this stops shipping the engines; it does not make the policy impossible to infer from many observed
  recommendations. No earlier public deployment or distributed engine files are recorded in the repo.

## 6. Presence and login records

* Heartbeat per open tab every 25 s (configurable) and on visibility/focus changes; `pagehide` beacon removes the
  tab row; stale after 90 s. Aggregated per account: Connected — visible / Connected — background / Connection lost
  (last seen) / Logged out. One closed tab does not disconnect an account with another live tab. Visibility is a
  client-reported hint; the dashboard says so.
* At login: server-observed IP (`trust proxy` = `TRUST_PROXY` hops, Render = 1; never from the body), timestamp,
  session id, coarse device label from the User-Agent. Raw IPs are nulled after `LOGIN_IP_RETENTION_DAYS` (30) by an
  hourly job; login events are kept. A `region` column exists for a trusted proxy header; nothing fills it on Render.
* Customers get 403 on every admin route. The privacy page describes all of this, including that the owner may consult
  connection status when choosing their own playing times.

## 7. History

* Supabase Postgres is the source of truth: `app.games (account_id, game_id)` PK, `revision` strictly increasing, an
  upsert that only applies when `stored.revision < new.revision` (older or duplicate writes answer 409 with the stored
  revision). Owner always = the session account; imports force ownership and `source = 'imported'`.
* Client: `HostedHistoryRecorder` mirrors the local app's recorder semantics – one record per game, incremental
  saves on every accepted move, "Saved" only after the server confirmed, automatic retry with back-off plus manual
  retry and download, a localStorage mirror of the pending write and of the session **keyed by account id** (cleared
  on sign-out), restore after reload from the local cache or the server's active game (moves are replayed through the
  rules engine and invariant-checked).
* Export (one JSON, or one ZIP of everything via the existing bundle code) and import (JSON replay files) are kept.
  Old owner records from the research app stay in that app's IndexedDB and can be moved by export → import under the
  owner's hosted account; nothing is migrated automatically.

## 8. Owner dashboard (`/admin`)

Overview (connected now, per plan, active subscriptions, engine availability, worker pool), customer table with
search / plan / status / connection filters, create account (plan preset or custom engines, duration, activation
mode, device limit, payment reference, note, optional password; the password is shown once with a Copy button),
account panel (renew, set expiration, activate now, engines, apply preset, note/reference/device limit, suspend /
re-enable, reset password shown once and signs the customer out everywhere, sessions with revoke one/all, login
records, change log), presence tab, settings (TOTP enrolment, site name, Instagram handle/URL, customer-facing engine
names, IP retention, plan presets – editing a preset never changes existing accounts), audit log. It never shows a
customer's board or live game.

## 9. Database

`server/src/db/migrations/0001_init.sql` (mirrored in `supabase/migrations/`): schema `app` with `plan_presets`,
`accounts` (username, identity_email, role, enabled, plan, duration, activation mode, pending_hours, activated_at,
expires_at, max_sessions, payment_ref, note), `account_engines`, `renewals`, `sessions`, `presence`, `login_events`,
`games`, `audit_log`, `site_config`, `schema_migrations`; constraints and indexes; RLS enabled with no policies and
all privileges revoked from `anon`/`authenticated` (the server credential bypasses RLS, so ownership is enforced in
every query and the docs say so). Applied to the Supabase project **`52-private`** (ref `xtvsbnfswyfqjrvqfbau`,
us-east-2, free plan, created during the session) and recorded in `app.schema_migrations`. The server also applies
pending migrations on start under an advisory lock.

## 10. Verification performed

* Type checks (frontend + server) clean.
* **37 server tests** (`npm run test:hosted`) against a real embedded PostgreSQL 18 with an in-memory credential
  double: admin-created customer logs in; no registration; generic errors and no identity leak; first-login
  activation exactly once under 6 concurrent logins; 24 h / 168 h exact; revoked session / suspended account refused;
  logout; device limit; CSRF; login rate limit; owner TOTP enrol/verify/login; Regular cannot request B/C/Blitz or
  arbitrary ids; Custom grants; C cannot be assigned; expiry enforced on an open session; answer withheld when access
  expired or session revoked during computation; impossible positions refused; **server path equals
  `createOptimalRecommender` bit-for-bit on 3 whole decks (156 decisions)** with equal budgets; idempotent renewals;
  additive on max(now, expiry); suspension survives renewal; pending-hours renewal + activate-now once; set
  expiration; engine grants; preset edits never touch accounts; audit entries; password reset shown once; config;
  sanitisation; revision guard; cross-account isolation; restart on the same DB keeps history and sessions; import
  ownership; records after expiry; oversized records refused; presence aggregation; stale after threshold; customers
  blocked from admin data; login records + IP redaction; bundle audit.
* **6 Playwright flows** (desktop Chrome + Pixel 7) against the real server in dev mode: login → recommendation →
  Saved → reload restores → Undo → History; the wire answer has only the allowed keys; owner creates a customer in
  the dashboard (password shown once), the customer signs in with Premium, the owner expires the account and the
  customer's open tab locks with the expired message.
* Manual checks in a browser: login, play, restore, phone layout at 375 px, menu, Blitz tab, dashboard, settings,
  privacy page. The bundled production server (`server/dist`) was smoke-tested: readiness, login, recommendation,
  static shell.
* **Latency** (`npm run latency:hosted`, 12-core dev machine, real HTTP + worker threads; a saturation test where
  each simulated player sends the next card instantly):

| engine | players | workers | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|
| A | 2 | 1 | 38 ms | 202 ms | 521 ms | 704 ms |
| A | 4 | 1 | 103 ms | 325 ms | 884 ms | 1,038 ms |
| A | 8 | 2 | 136 ms | 421 ms | 1,040 ms | 1,383 ms |
| A | 16 | 4 | 125 ms | 420 ms | 662 ms | 889 ms |
| B | 8 | 2 | 124 ms | 481 ms | 604 ms | 1,065 ms |

In-process compute per decision (budgets 80 ms search / 400 ms exact-endgame window): mean 33 ms, p50 12 ms, p95
140 ms, max 458 ms. Not a Render measurement.

## 11. What could NOT be verified, and remaining blockers

1. The Supabase service-role key and database password were not available, so the live Supabase Auth path
   (`admin.createUser`, `signInWithPassword`, MFA enrol/verify) ran only against the in-memory double. The SQL ran
   against a real Postgres and the schema was applied to the real project.
2. A live probe showed Supabase Auth **rejects reserved identity domains** (`.invalid`, `.example`, `.test`,
   `.localhost`): "Email address … is invalid". The default identity domain was therefore changed to
   `id.<host of APP_ORIGIN>`; `INTERNAL_IDENTITY_DOMAIN` overrides it, and the bootstrap command explains the error if
   Supabase refuses the domain. Whether Supabase also checks MX records could not be confirmed (sign-up probes hit the
   e-mail rate limit); the first `bootstrap:owner` run will settle it.
3. Supabase dashboard settings with no API here: disable public sign-ups, disable all providers except email, turn
   off e-mail confirmation.
4. Render: create the service from `render.yaml`, paste secrets, deploy, run `npm run bootstrap:owner`, enrol MFA,
   set the Instagram handle in Settings.
5. ~~Engine C must be integrated~~ – done on 2026-10-18 (section 2); Experimental = C + B is assignable.
6. Design notes: no server-side pre-search (the browser app pondered the next decision in a worker), so under tight
   production budgets the server can search shallower than the local app in rare close positions (measured in
   `docs/hosted/HANDOFF.md`, "Effect of the missing background pre-search"); rate limits and the engine queue are per
   process.

## 11a. Round 2 (2026-10-18) in short

Engine C integrated and validated (hash-pinned, server path = in-process recommender decision by decision); device
limit made atomic (row-locked `openSession`, concurrency tests with limits 1 and 3); `render.yaml` completed
(`SUPABASE_ANON_KEY`, `ENGINE_WORKERS=1` explicit, all required variables); production refuses the dev provider,
insecure cookies, disabled MFA and placeholders; only `dist/` is served; `scripts/hosted/verifySupabase.ts` exercises
the real Supabase provider end to end once the secrets exist (its in-memory self-check passes); latency script runs
against a deployed instance with paced players and reports memory. Still outstanding and NOT verifiable without the
owner: the live Supabase run, the Render deployment, the deployed customer workflow and the Render latency numbers.
The current test counts and measurements are in `docs/hosted/HANDOFF.md`.

## 12. Where things are

```
server/src/   config, log, db/{pool,repo,migrations}, auth/{sessions,csrf,rateLimit,totp,provider},
              access/entitlement, engine/{registry,compute,pool,worker}, services/{context,accounts,login,me},
              http/{middleware,routes/{auth,engine,games,presence,admin,health}}, app, index, cleanup,
              devStack, devSeed, cli/{migrate,bootstrapOwner}
server/test/  harness, globalSetup (embedded Postgres), auth/engine/subscription/games/presence/bundleAudit tests
shared/       api.ts (wire contract), sanitise.ts (record whitelist)
src/hosted/   main, HostedApp, api, authStore, presence, router, hostedGameStore, hostedHistory, hostedJournal,
              useHostedKeyboard, hosted.css, components/{GameParts,GameScreen,SubscriptionTimer,LoginScreen,
              StatusScreens,HistoryScreen,HReplay,AdminDashboard}
scripts/hosted/ buildServer (esbuild), auditBundle, latency, timeCompute
e2e/          playwright.config, flows.spec
docs/hosted/  HANDOFF (status), DEPLOY (Supabase + Render + operations), ARCHITECTURE, DEVELOPMENT
render.yaml · .env.example · supabase/migrations · index.html (hosted) · local.html (research app, dev only)
```

Commands: `npm run typecheck && npm run typecheck:hosted`, `npm run test:hosted`, `npm run build:hosted`,
`npm run audit:bundle`, `npm run test:e2e`, `npm run latency:hosted`, local stack without Supabase:
`node --env-file=server/dev.env --import tsx server/src/index.ts` (seeds an owner and a demo customer, prints their
passwords once in the log).
