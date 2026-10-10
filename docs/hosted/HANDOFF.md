# HANDOFF – 52 Private (hosted subscription product), 2026-10-10

Branch `hosted/52-private` (from the maze branch head `7955990`). Read `ARCHITECTURE.md` (how it fits together),
`DEPLOY.md` (Supabase + Render, owner bootstrap, operations) and `DEVELOPMENT.md` (how to run and test) next to this.
The research app under `src/` is untouched and still runs locally (`npm run dev:local`).

## Engine identities (verified against the repository)

| | identity in the repo | hosted id | status |
|---|---|---|---|
| A | Optimal-8, leaf model `streak-full-v2` (`src/config/optimalEngine.ts`) | `engine_a` | available |
| B | Optimal-8 search with leaf model `maze-lin-v1c` (`src/config/mazeEngine.ts`, maze/docs/IDENTITIES.md) | `engine_b` | available |
| C | `maze-lin-v2a` | `engine_c` | **does not exist in this repository** (no model under `src/strategies/generated`, no benchmark record; `maze/docs/IDENTITIES.md` lists C as "selected later"). Registered **unavailable**: it cannot be assigned, the Experimental preset is refused at account creation, and `/api/engine/recommend` refuses it. Nothing was substituted. |
| – | 21 Blitz preset of Optimal-8 (`src/config/blitzEngine.ts`) | `engine_blitz` | available; assignable through Custom plans only (a different game: separate board, Blitz keys) |

No model was retrained, no strategy parameter changed, no research benchmark run.

## What was implemented

* **Server** (`server/`): Express 5 + TypeScript (ESM, Node 22/24), bundled with esbuild to `server/dist`.
  Cookie sessions (HttpOnly/Secure/SameSite=Lax, HMAC-hashed tokens in Postgres, sliding idle + absolute expiry,
  revocation, per-account device limit), username → opaque Supabase identity lookup done only on the server, generic
  login errors, per-IP and per-username login rate limits, CSRF (custom header + Origin + Sec-Fetch-Site), security
  headers / CSP, no-store on `/api`, JSON size limits, request-level engine rate limit and per-account in-flight cap.
* **Engines on the server only** (`server/src/engine`): explicit registry, legal-position validation, worker-thread pool
  with queue/timeouts, the app's own live search configuration, reduced answers (`action, column, holdColumn, busts,
  recovery`), access re-checked after the computation, Blitz known-next-card and undo-recovery supported.
* **Subscriptions**: Daily 24 h / Weekly 168 h / Custom; activation on first login (atomic single-row UPDATE) or
  immediately; renewal = max(expiry, now) + hours under the row lock with idempotency keys; set-expiration;
  activate-now; suspension independent of renewal; owner never gated by the clock.
* **Presence + login records**: heartbeats per tab (25 s, stale 90 s, configurable), aggregated per account
  (visible / background / connection lost / logged out), total connected and per-plan counts, server-observed IP +
  device label at login, IP retention cleanup (30 days default, configurable), nothing readable by customers.
* **History**: Supabase Postgres is the source of truth (`app.games`, per-account primary key, revision guard,
  retry-safe), account-scoped local cache for reload recovery, "Saved" only after the server confirmed, automatic
  retry with back-off, download of the game in progress, ZIP export of everything, import under the signed-in account,
  records kept after expiry, sanitised on the server (no engine internals ever stored).
* **Customer app** (`src/hosted`): login, game (board, card pad, recommendation, Hold, Undo/fix, New game,
  History, engine tabs only when more than one engine, red HHH:MM:SS countdown on the server clock, Blitz controls),
  history + replay, expired / suspended / pending screens with the Instagram link, privacy page, sign out. No sound,
  haptics, explanations, research controls, settings menus or diagnostics.
* **Owner dashboard** (`/admin`): overview (connected now, per plan, active subscriptions, engine availability),
  customer table with search / plan / status / connection filters, create account (password shown once with Copy),
  account panel (renew, set expiration, activate now, engines, apply preset, note, payment reference, device limit,
  suspend / re-enable, reset password shown once, sessions + revoke one/all, logins, audit trail), presence tab,
  settings (TOTP enrolment through Supabase MFA, site name, Instagram, engine display names, retention, presets),
  audit log. Owner role comes from the database row only; the first owner is created by `npm run bootstrap:owner`.
* **Database**: `server/src/db/migrations/0001_init.sql` (mirrored in `supabase/migrations/`), private schema `app`,
  RLS on + no policies + revokes for the API roles; applied to the Supabase project `52-private`
  (`xtvsbnfswyfqjrvqfbau`, us-east-2, free plan) and recorded in `app.schema_migrations`.
* **Deployment**: `render.yaml`, `.env.example` (placeholders only), health `/healthz` + readiness `/readyz`,
  migrations on start, docs.

## What was verified

* `npm run typecheck` + `npm run typecheck:hosted`: clean.
* **Server suite** `npm run test:hosted` – 37 tests, 6 files, against a real embedded PostgreSQL 18 (not mocks):
  admin-created customer logs in; no registration route and admin create needs an owner; generic errors, no identity
  leak; first-login activation exactly once under 6 simultaneous logins; 24 h / 168 h exact; revoked session and
  suspended account refused; logout; device limit; CSRF; login rate limit; owner TOTP enrol/verify/login; Regular
  cannot request B/C/Blitz or arbitrary ids; Custom grants; C unavailable → cannot be assigned; expiry enforced on an
  open session (server clock, device clock irrelevant); answer withheld when access expired or session revoked during
  the computation; impossible positions refused; **server path = `createOptimalRecommender` bit-for-bit on 3 whole
  decks (156 decisions)** with equal budgets; idempotent renewals; additive on max(now, expiry); suspension survives
  renewal; pending-hours renewal + activate-now (once); set-expiration; engine grants; preset edits never touch
  accounts; audit entries; password reset shown once + signs out everywhere; config; sanitisation strips every engine
  field; revision guard (older / same revision refused); cross-account isolation; restart on the same DB keeps history
  and sessions; import ownership; records readable/saveable after expiry; oversized records refused; tabs/devices
  aggregate; one closed tab keeps the account connected; stale after threshold; customers get 403 on every admin
  route; login records + IP redaction; production bundle audit.
* **Browser tests** `npm run test:e2e` – 6 passed (desktop Chrome + Pixel 7): login → recommendation → Saved →
  reload restores the board → Undo → History shows the game in progress; the wire answer carries only the allowed
  keys; owner creates a customer in the dashboard (password shown once, hidden on Done), the customer signs in with
  the Premium engine, the owner expires the account and the customer's open tab locks with "Your access has expired.
  DM us on Instagram to renew."
* **Bundle audit** `npm run audit:bundle` on `dist/` (5 files, 396 KB): no model names, no value-model loader, no
  search / endgame / feature / heuristic code, no ponder or research tooling, no source maps, no WebAssembly.
  `local.html` (the research app) is excluded from the production build by configuration.
* **Manual, in the browser pane** (dev stack): login, play, restore after reload, phone layout (375 px: countdown
  on its own row), menu, Blitz tab (separate game, WILD card, SAW NEXT), owner dashboard (table, account panel,
  settings), privacy page.
* **Latency** (`npm run latency:hosted`, this machine: 12 logical CPUs, Node 24; the real server over HTTP with worker
  threads; every simulated player sends the next card the instant the previous answer arrives – a saturation test,
  far above human pace):

| engine | concurrent players | workers | requests | req/s | mean | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|---|---|---|
| A | 2 | 1 | 104 | 28.5 | 70 ms | 38 ms | 202 ms | 521 ms | 704 ms |
| A | 4 | 1 | 208 | 30.2 | 132 ms | 103 ms | 325 ms | 884 ms | 1,038 ms |
| A | 8 | 2 | 416 | 46.6 | 171 ms | 136 ms | 421 ms | 1,040 ms | 1,383 ms |
| A | 16 | 4 | 832 | 96.2 | 151 ms | 125 ms | 420 ms | 662 ms | 889 ms |
| B | 8 | 2 | 416 | 49.4 | 147 ms | 124 ms | 481 ms | 604 ms | 1,065 ms |

  In-process compute per decision (no HTTP, `scripts/hosted/timeCompute.ts`, budgets 80 / 400 ms): A mean 33 ms,
  p50 12 ms, p95 140 ms, max 458 ms (exact-endgame solves are the tail). 0 errors in every run. These numbers are
  NOT a Render measurement: a Starter instance is slower and has half a core – measure there before promising
  capacity (DEPLOY.md §7).

## Known limitations and honest notes

* The server has no background pre-search (the browser app pondered the next decision in a worker). Each answer is
  one bounded search with the app's live configuration; `ENGINE_TIME_BUDGET_MS` / `ENGINE_ENDGAME_BUDGET_MS` trade
  latency for depth. The equivalence test holds with equal budgets; under production budgets the server's decisions
  can be shallower than the local app's pondered ones in rare close positions.
* Moving the engines to the server stops shipping them; it does not make the policy impossible to infer from many
  observed recommendations. There is no record of a previous public deployment of the app or of distributed engine
  files in this repository (the earlier `dist/` was a local, git-ignored build); if the app was ever hosted or shared
  before, those copies cannot be recalled.
* Rate limits and the engine queue are per process (one web service).
* Session records keep the login IP for the retention period, then it is nulled; the Supabase `auth` schema keeps
  the opaque identity e-mails (never shown).
* `.invalid` / `.example` / `.test` identity domains are rejected by Supabase Auth (verified live): the default is
  `id.<host of APP_ORIGIN>`.

## Actual remaining blockers (need the owner)

1. **Supabase secrets**: the service-role key and the database password are not available to this environment, so
   the Supabase Auth path (`createUser`, `signInWithPassword`, MFA enrol/verify) ran only against the in-memory
   double; the SQL ran against a real Postgres (embedded) and the schema was applied to the real project. First
   production login + owner MFA enrolment must be exercised after deployment (DEPLOY.md §1–3).
2. **Supabase dashboard settings** that have no API here: disable *Allow new users to sign up*, turn off every
   provider except email, turn off *Confirm email* (DEPLOY.md §1).
3. **Render**: create the service from `render.yaml`, paste the secrets, deploy, run `npm run bootstrap:owner`.
4. **Instagram** handle / URL in the dashboard settings (seeded empty).
5. Engine C: integrate and validate `maze-lin-v2a` before offering Experimental.

## Next steps (not blockers)

* Measure latency on the deployed Render instance and pick the instance size / `ENGINE_WORKERS` accordingly.
* Optional: approximate region from a trusted proxy header (Render provides none) – the column exists, unused.
* Optional: server-side pre-search for the next decision per active game (would restore the browser app's pondered
  depth at the cost of worker time).

## Files

```
server/src/            config, log, db/{pool,repo,migrations}, auth/{sessions,csrf,rateLimit,totp,provider},
                       access/entitlement, engine/{registry,compute,pool,worker}, services/{context,accounts,login,me},
                       http/{middleware,routes/*}, app, index, cleanup, devStack, devSeed, cli/{migrate,bootstrapOwner}
server/test/           harness, globalSetup (embedded Postgres), auth/engine/subscription/games/presence/bundleAudit tests
shared/                api.ts (wire contract), sanitise.ts (record whitelist)
src/hosted/            main, HostedApp, api, authStore, presence, router, hostedGameStore, hostedHistory, hostedJournal,
                       useHostedKeyboard, hosted.css, components/{GameParts,GameScreen,SubscriptionTimer,LoginScreen,
                       StatusScreens,HistoryScreen,HReplay,AdminDashboard}
scripts/hosted/        buildServer (esbuild), auditBundle, latency, timeCompute
e2e/                   playwright.config, flows.spec
docs/hosted/           this file, DEPLOY, ARCHITECTURE, DEVELOPMENT
render.yaml · .env.example · supabase/migrations · index.html (hosted) · local.html (research app, dev only)
```
