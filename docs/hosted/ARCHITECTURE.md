# 52 Private – architecture

```
browser (src/hosted)                      Render web service (server/)                    Supabase
┌──────────────────────────┐   HTTPS      ┌──────────────────────────────────────┐        ┌───────────────┐
│ React app, game rules,   │ ───────────▶ │ Express 5 (TypeScript, ESM)          │ ─────▶ │ Postgres      │
│ board, history UI        │  cookie      │  /api/auth, /api/me, /api/engine,    │  pg    │  schema app   │
│ NO engine code           │  session     │  /api/games, /api/presence, /api/admin│        ├───────────────┤
│ (dist/ audited)          │ ◀─────────── │  worker_threads engine pool          │ ─────▶ │ Auth (GoTrue) │
└──────────────────────────┘   JSON       │  src/engine/* + models (server only) │ sb-js  │  passwords,   │
                                          └──────────────────────────────────────┘        │  owner TOTP   │
                                                                                          └───────────────┘
```

## Pieces

* `shared/api.ts` – the wire contract. A recommendation on the wire is `{ action, column, holdColumn, busts,
  recovery, requestId, revision, serverNow }`; nothing else about the decision leaves the server.
* `shared/sanitise.ts` – every game record a client sends is validated and stripped before it is stored (moves,
  events, scores and journal survive; values, alternatives, reasons, search telemetry are nulled).
* `server/src/engine/registry.ts` – the only mapping from an engine id (`engine_a`, `engine_b`, `engine_c`,
  `engine_blitz`) to code + model + search configuration. `engine_c` = `maze-lin-v2a`, hash-pinned and validated at start-up.
  `compute.ts` rebuilds a legal `GameState` from the DTO and runs the app's `createOptimalRecommender`; `pool.ts`
  runs it in worker threads with a queue, per-account cap and timeout; `worker.ts` is the thread entry.
* `server/src/auth/*` – session tokens (`<id>.<secret>`, HMAC in the DB), CSRF (custom header + Origin + Sec-Fetch-
  Site), rate limiting (per IP and per username, sliding window), the credential-store port (`provider.ts`:
  Supabase implementation + in-memory test double, including TOTP).
* `server/src/services/*` – account provisioning (Auth user first, DB row second, compensation on failure), login
  (atomic first-login activation, device limit, login record), `/api/me`.
* `server/src/db/repo.ts` – every SQL statement, parameterised, ownership in every customer query. `migrations/` –
  the schema. The server credential bypasses RLS: RLS + revokes are a second fence for the public API roles only.
* `server/src/http/*` – middleware (session, guards, security headers, errors) and routes.
* `src/hosted/*` – the customer app: `hostedGameStore.ts` (async recommendation flow with generation counters so a
  late answer never lands on a newer board), `hostedHistory.ts` (server-backed recorder, revision-guarded writes,
  localStorage mirror per account), `authStore.ts` (session + server-clock countdown), `presence.ts` (heartbeats),
  components (game, history, replay, login, expired, privacy, admin dashboard).
* `src/*` (unchanged research app) – rules + engines; still runnable locally via `local.html` (`npm run dev:local`).
  Only rules/board code is imported by `src/hosted`; `scripts/hosted/auditBundle.ts` proves the build contains no
  engine, model or research tooling.

## Request lifecycle of a card

1. The player taps a rank. The store checks the game locally (not over, rank available), marks the input pending and
   POSTs `{engine, requestId, gameId, revision, card, knownNext, state, recovery?}`.
2. The server: session live? → account enabled, subscription active (DB clock)? → engine granted and available? →
   shape + legality of the position → worker pool (queue, per-account cap, timeout) → **re-check** session, account,
   subscription and grant → answer.
3. The store applies the answer only if the generation counter still matches (no undo / new game / engine switch /
   correction meanwhile) – through the same pure `enterCard` the local app uses – then queues the history write.

## Subscription state machine

`enabled` × (`activated_at`, `expires_at`): pending_activation (first-login mode, not yet logged in) → active →
expired. Renewal: `expires_at = max(expires_at, now) + hours` under the row lock, keyed by an idempotency key
(`app.renewals.idempotency_key` unique). `enabled=false` is orthogonal and is never changed by a renewal.
The browser countdown is `expiresAt − serverNow` with the measured clock offset; it only triggers a re-read of
`/api/me`. Expiry (and suspension and revocation) is enforced by the server on every protected request, and again
after a computation.

## Presence

`app.presence(session_id, tab_id)` rows, upserted by heartbeats (every `HEARTBEAT_SECONDS`, on visibility change,
on focus), deleted on `pagehide` beacons, logout and revocation; aggregated per account on read: any fresh tab →
connected (visible if any visible tab), else live sessions → connection lost (last seen), else logged out. Stale
after `PRESENCE_STALE_SECONDS`. Visibility is a client hint.

## Known limits

* One process: rate limits and the engine queue are per instance. Scaling to several instances would need a shared
  limiter (not needed at this size).
* The server search uses the app's live configuration with per-request time budgets (`ENGINE_TIME_BUDGET_MS` /
  `ENGINE_ENDGAME_BUDGET_MS`) and no background pre-search; see `docs/hosted/HANDOFF.md` for the equivalence tests,
  the measured effect of the missing pre-search and the latency numbers.
* `engine_c` = `maze-lin-v2a` (copied from the research branch; integration validated in `server/test/engineC.test.ts`).
  The research verdict (maze/docs/REPORT.md Part 7) is C − B +24.0 [−1.8, +50.2] on 5,000 decks: not proven better
  than B, which remains the best reported model. Experimental = C + B; nothing in the product calls C superior.
* Device limits are enforced in one row-locked transaction per login (`repo.openSession`); the credential checks
  happen before the lock.
* Public `/healthz` and `/readyz` carry only a status; the detailed diagnostics (pool, budgets, memory, uptime) are
  behind the owner session + MFA at `/api/admin/diagnostics`.
* Request bodies: route-specific JSON parsers run before the general 64 KB one (a game save may be up to
  `MAX_GAME_RECORD_BYTES` + 64 KB; an import request up to `IMPORT_MAX_BYTES` + 64 KB and `IMPORT_MAX_RECORDS`
  records – the client batches larger imports); everything else is capped at 64 KB.
* Expired customers: history reads and export stay available; saves, deletes, imports and recommendations need an
  active subscription (the client keeps an unsaved game in its account-scoped mirror and replays it after renewal).
* Bind address and client address: `HOST` (unset = every interface; `127.0.0.1` behind a tunnel on the same machine).
  The client address comes from Express within `TRUST_PROXY` hops, or from `CLIENT_IP_HEADER` / `CLIENT_REGION_HEADER`
  (Cloudflare `cf-connecting-ip` / `cf-ipcountry`). Trusting a hop does not authenticate such a header – any client
  that could reach the port directly could set it – so in production the headers are accepted only together with a
  loopback `HOST`: the proxy on the same machine is then the only possible client, and that boundary, not the trust
  setting, is what makes the header authoritative (`config.ts` refuses any other combination).
* Private identities: Supabase Auth needs an e-mail per user. With `INTERNAL_IDENTITY_DOMAIN` (a domain the owner
  controls) opaque `<random>@domain` addresses are generated; without it, production never derives a domain from the
  hosting hostname – every account is created with an owner-supplied private identity e-mail (admin form field /
  `bootstrapOwner --identity-email`). Customers log in with the username only and never see the identity.
* Pilot scope (2026-10-20): no customer access codes, no remote sign-out-everywhere control and no device-limit
  management in the UI (the APIs and tests behind them remain); the dashboard's main workflow is one create form
  (username, password + generator, engine checkboxes, hours) and one account panel.
