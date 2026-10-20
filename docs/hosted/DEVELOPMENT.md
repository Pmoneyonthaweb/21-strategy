# 52 Private – development

```
npm ci
npm run typecheck && npm run typecheck:hosted            # frontend + server types
npm run test:hosted                                      # server suite (embedded PostgreSQL, in-memory auth)
npm run build:hosted                                     # dist/ (audited) + server/dist (esbuild bundles)
npm run audit:bundle                                     # the browser-asset audit on its own
npm run test:e2e                                         # Playwright: desktop + phone flows against the real server
npm run latency:hosted -- --players 8 --decks 1 --workers 2   # end-to-end recommendation latency (local stack)
npx tsx scripts/hosted/quality.ts --games 40                  # app path with pre-search vs hosted path, same decks
node --import tsx scripts/hosted/verifySupabase.ts --memory   # the live-auth verification script's self-check
node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts   # the same against the real Supabase project
```

## Running the whole stack locally without Supabase

`node --env-file=server/dev.env --import tsx server/src/index.ts` (the `.claude/launch.json` entry `hosted-dev`) starts
an embedded PostgreSQL cluster in a temp directory and an in-memory credential store (`DEV_INMEMORY=1`), applies the
migrations, seeds an owner (`owner`) and a customer (`demo`) and prints both generated passwords once in the log, then
serves the production build from `dist/` on http://localhost:3000. Set `DEV_OWNER_PASSWORD` / `DEV_CUSTOMER_PASSWORD`
to choose them. Frontend changes need `npx vite build` (or run `npm run dev` on :5173, which proxies `/api` to :3000).

## Running against the real Supabase project

Copy `.env.example` to `.env`, fill the Supabase values, then `node --env-file=.env --import tsx server/src/index.ts`.
`node --env-file=.env --import tsx server/src/cli/bootstrapOwner.ts --username <name>` creates the owner and prints
the password once, plus the private dashboard bookmark. No Dashboard menu link is shown.
To recover the URL, replace `--username <name>` with `--show-admin-url`. For the seeded local stack, use
`--env-file=server/dev.env` instead. See [PRIVATE-ADMIN.md](PRIVATE-ADMIN.md).

## The research app

`npm run dev:local` opens `local.html` – the original 21 Strategy app with the engines in the browser, untouched.
It is never built into `dist/` (`vite.config.ts` builds `index.html` only). Its history lives in the browser's IndexedDB
as before; to move those games to a hosted account, use *History → Download all* there and *Import replay files* in
the hosted History screen (unzip the archive first and select the JSON files) – they are imported under the signed-in
account, never under someone else's.

## Tests worth knowing

* `server/test/auth.test.ts` – create + login, no registration, generic errors, atomic first-login activation,
  exact 24 h / 168 h, revoked session, suspension, logout, device limit, CSRF, rate limit, owner MFA.
* `server/test/engine.test.ts` – A/B/C permissions through the API, Custom plans, Experimental = C + B, expiry with an
  open session, result withheld after expiry / revocation mid-computation, impossible positions, and the equivalence
  of the server path with `createOptimalRecommender` on whole decks (identical moves with an unexhaustible budget).
* `server/test/engineC.test.ts` – maze-lin-v2a: file and model.json hashes pinned to maze/docs/IDENTITIES.md, feature
  count / phases / rules version, loader acceptance, distinct from B, registered + available, server path = in-process
  recommender with the same model on whole decks.
* `server/test/deviceLimit.test.ts` – simultaneous successful logins with max_sessions 1 and 3 leave exactly that many
  usable sessions (row-locked `repo.openSession`); first-login activation still once; password reset revokes all.
* `server/test/config.test.ts` – production refuses DEV_INMEMORY, insecure cookies, disabled MFA, placeholders and
  http origins; ENGINE_WORKERS semantics ("1", "0", empty = automatic).
* `server/test/static.test.ts` – only dist/ is served: source, engine, env and server files are unreachable; security
  headers present.
* `server/test/expiryAndLimits.test.ts` – expired session: reads/export 200, save/delete/import/recommend 403
  ACCESS_EXPIRED, record intact, saves again after renewal; a >64 KB record is saved and restored, an oversized one
  refused; non-game routes keep the 64 KB limit; imports bounded by count; `/healthz` + `/readyz` minimal,
  `/api/admin/diagnostics` needs owner + MFA.
* `server/test/subscription.test.ts` – idempotent renewals, additive on max(now, expiry), suspension survives renewal,
  pending-hours renewal + activate-now, set-expiration, engine grants, presets never touch accounts, audit, password
  reset shows once + signs out, site config.
* `server/test/games.test.ts` – sanitisation strips engine internals, revision guard, cross-account isolation,
  restart on the same DB, import ownership, records after expiry, size limit.
* `server/test/presence.test.ts` – tabs/devices aggregate, one closed tab does not disconnect, stale after threshold,
  customers cannot read presence/logins, login records + IP retention cleanup.
* `server/test/bundleAudit.test.ts` – dist/ has no engine code, models, research tooling or source maps.
* `e2e/flows.spec.ts` – login → recommendation → saved → reload restores → undo → history; the wire answer has only
  the allowed keys; owner creates a customer in the dashboard (password shown once), the customer signs in, the owner
  expires the account and the open customer tab locks with the expired message. Desktop and Pixel 7 viewports.
