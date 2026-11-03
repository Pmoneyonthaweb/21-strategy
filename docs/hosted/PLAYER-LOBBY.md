# Live player lobby

The public read-only page is `/lobby` on the existing website origin. Signed-in members can publish a required denomination for each permitted game independently. The game screen has a Players tab at the right edge showing the online count and any denomination overlap. It opens a nonmodal panel beside the board on screens at least 900px wide, reserving space so the cards remain clear. On narrower screens it opens below the board and returns to the game when closed. Escape closes the panel; typing or selecting inside it does not trigger game shortcuts. The menu opens the same panel without leaving the active game. No second host, login provider, or new secret is needed.

Supported games on this branch are 52 Card (`triumph`) and 21 Blitz (`blitz`). Regular/Premium/Experimental engines share the underlying 52 Card entry. Solitaire is not present on the base hosted branch and is not advertised by this change. When integrating a new supported game, update the shared game registry, API game type/validation, entitlement matching, and database game constraint together.

Amounts are integer cents from the twelve-value allowlist in `shared/lobby.ts`. One user can publish several games at different amounts. Stop affects only the selected game; Stop All affects that user's entries only. Opening an engine never automatically selects an amount or declares external play. Overlap warnings are advisory; an explicit Continue Anyway action permits overlap. External matchmaking is not controlled or verified by this feature.

## Identity and visibility

Public responses contain a dedicated alias, latest presence timestamp, current game names and denominations. They omit login names, account/session IDs, addresses, devices, engine internals and subscription details. A random public alias is assigned initially. Members can explicitly choose a recognizable public nickname; uniqueness is case-insensitive. The UI states what is publicly visible before users publish status. Aliases are rendered as text, not HTML.

Writes use existing same-origin cookie sessions, CSRF controls and active account/engine grants. Request bodies cannot select another account. Tables remain in the existing private `app` schema with RLS enabled and no access for Supabase's anon/authenticated roles. The backend's existing database credential performs authorized queries.

## Live behavior

- Shared snapshots poll every five seconds; failures back off to at most 30 seconds. A visible connection indicator marks retained results as potentially stale on failure.
- Online presence uses the existing site heartbeat and configured stale threshold (currently 25-second heartbeats and 90-second freshness in the initial site configuration). Multiple fresh tabs aggregate into one player.
- Playing leases renew every 25 seconds only from the document that explicitly started/updated that game, on the game/lobby screen. A playing lease expires after 120 seconds; current occupancy also requires fresh presence for its originating tab.
- Reloading creates a new document identity and does not restore renewal tokens. Users must explicitly Start/Update again to keep playing status alive. Visiting another screen or closing the page stops lease renewal. Closing one tab does not mark another fresh tab offline.
- Tokens rotate with updates. Heartbeats only update existing fresh matching leases and never insert them. Stop deletes the entry; late heartbeats cannot recreate it. Profile revision checks reject delayed edits from another tab. Anonymous reads cannot publish or renew presence.
- Logout/revoked sessions, disabled/expired accounts and revoked game grants are excluded on read and cannot renew eligible playing state. Cleanup timing is not used to determine freshness.
- Simultaneous starts can both succeed before either sees the other's entry; the next shared snapshot warns both. No exclusive reservation or safe-match guarantee is claimed.

## Schema and checks

`server/src/db/migrations/0002_player_lobby.sql` adds `app.lobby_profiles` and `app.lobby_entries`. It does not rewrite existing accounts, subscriptions, sessions or history. The normal application migration runner applies it once under its existing advisory lock. The server build copies it into `server/dist/migrations`.

Run on a normal development machine or CI with supported PostgreSQL/browser access:

```sh
npm ci
npm run build:hosted
node node_modules/vitest/vitest.mjs run --config server/vitest.config.ts server/test/lobby.test.ts server/test/static.test.ts server/test/presence.test.ts
npm run test:e2e -- e2e/lobby.spec.ts
```

Use a disposable database or the existing embedded test cluster, never production test accounts. The Playwright test uses only the configured local dev-seed accounts.

Validation while authoring:

- Client and server TypeScript checks passed.
- Vite production frontend build and server bundle generation passed. The environment blocks the tsx CLI's IPC listener, so the server build was run with the equivalent `node --import tsx scripts/hosted/buildServer.ts` invocation.
- Twelve focused API/database scenarios passed against PGlite's PostgreSQL engine through the real Express app with an in-process request/response adapter. A separate test drove two isolated React DOM sessions through that app: per-game updates, overlap confirmation, amount options and stopping one game while preserving another all passed.
- These adapter checks do not replace native PostgreSQL concurrency, TCP, or real-browser visual checks. The normal embedded PostgreSQL runner could not start under the environment's OS-user restrictions, and a Chromium binary was unavailable. Run the committed native tests and desktop/mobile Playwright test before deploying.

## Deployment handoff — not yet deployed

The feature was based on `hosted/52-private` commit `76e8d2966ab69b08ee4d3d4aa4422faef211727e`. Confirm the actual server checkout before merging/deploying: it may contain later or unpushed work. Preserve any server-local TLS/configuration fixes. Do not replace the whole current repository with an older archive.

1. On the Ubuntu server, inspect `systemctl cat 52private`, the actual WorkingDirectory, `git status --short`, branch and current commit. The discussed installation is `/opt/52-private`, with environment at `/etc/52private/env`. The repository's older AWS service template uses a different path; do not assume that template describes this Droplet.
2. Record the current deployed commit and retain its working release/build for rollback. Take a restorable database backup and preserve configuration using the existing backup process; never paste credentials or the environment file into chat/logs. Resolve any local source changes before updating.
3. Review/merge or integrate the feature onto the confirmed current production branch, run the checks above in staging, then fetch that exact reviewed commit on the server. Install dependencies from the unchanged lockfile and run `npm run build:hosted` in the verified checkout as the app user.
4. Apply the additive migration through the existing migration workflow. If using the compiled migration entry, run `node --env-file=/etc/52private/env server/dist/migrate.js` as the app user from the verified checkout, using the existing TLS configuration. Do not substitute a guessed database URL or disable certificate checks. Startup also applies pending application migrations.
5. Restart the verified `52private` service and inspect `systemctl is-active 52private`, its journal, and the local `/readyz` endpoint using the actual configured port. No reverse-proxy streaming changes are needed: the lobby uses ordinary HTTP polling.
6. Open `/lobby` anonymously; use two test members to verify the same/different denominations, per-game Stop, live overlap warnings and nickname visibility. Confirm mobile layout and game keyboard input. Only then distribute the public lobby link.

For rollback, restore the retained previous release/build and restart the service. Leave the additive lobby tables in place; the earlier app ignores them. Do not run a destructive schema rollback or remove application users. If data restoration is needed for a separate incident, use the verified backup procedure.
