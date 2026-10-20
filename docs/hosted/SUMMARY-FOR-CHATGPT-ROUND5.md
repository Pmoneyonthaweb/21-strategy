# 52 Private – round 5 (2026-10-20): pilot for fewer than five testers on the PC + Cloudflare Tunnel + a NEW Supabase project

Self-contained summary for another assistant. Repo `Pmoneyonthaweb/21-strategy`, branch **`hosted/52-private`**,
worktree `C:\Users\rania\Desktop\game-hosted`. Whole-product overview: `README-FOR-CHATGPT.md`; status file:
`HANDOFF.md`; operator runbook: `WINDOWS-TUNNEL.md`; private dashboard: `PRIVATE-ADMIN.md`.

## 1. The brief (owner's simplified scope)

Finish a working private test setup for fewer than five testers using the Windows PC, a Cloudflare Quick Tunnel and
a NEW Supabase organisation/project. Customers log in with username + password created in the admin dashboard,
see only their assigned engines (one opens directly, several as tabs), keep game controls, history and a countdown.
No customer access codes, no remote logout-all, no device-limit management. Simple admin: username, password with
generator, engine checkboxes, hours; create / rename / reset password / change engines / add time or set expiry /
enable-disable / see status. Integrate PR #8 (private owner URL). Subscription timing rules as before (first-login
activation once, server clock, backend enforcement, idempotent renewals). Connect the new project without mixing
credentials; stable private identities; no invented domain under someone else's domain. Finish the Windows hosting
corrections (explicit `NODE_ENV=production`, `--env-file`, compiled bootstrap, pid identity checks, correct client-IP
wording). Verify everything possible; never ask for secrets in chat.

## 2. What was done

1. **PR #8 merged** into `hosted/52-private` (conflict in HANDOFF resolved). Dashboard only via the private
   `/owner/<random>` bookmark; no menu link; `/admin` → 404; owner + MFA still enforced on the API; the bootstrap
   prints the bookmark.
2. **Dashboard rewritten for the pilot**: *New account* = username, password (+ *Generate* in the browser; empty =
   generated on the server), engine checkboxes, hours. Account panel: status + time left, *Add time*, *Set
   expiration*, *Start now*, engines, *Rename*, *Reset password*, *Disable/Enable*; logins (address + country),
   connection and change log behind *Show records*. Tabs: testers / settings (MFA, site, engine names) / records.
   Removed from the UI: device limit, revoke session(s), presets, payment reference, note, filters. Passwords shown
   once, never stored readable.
3. **Server API**: create needs only `username`, `engineIds`, `hours` (defaults: custom plan, custom duration,
   first-login activation); optional private `identityEmail`; `PATCH …/accounts/:id { username }` renames
   (normalised, unique, reserved names refused, audited); overview carries `identityEmailRequired`.
4. **Identity policy**: production never derives an identity domain from the hosting/tunnel hostname (the round-4
   `id.52private.trycloudflare.com` was wrong and is removed). Either `INTERNAL_IDENTITY_DOMAIN` (a domain the
   owner controls) or, without it, every account is created with an owner-supplied private e-mail (admin form
   field, `owner.ps1 -IdentityEmail`). Validated, lower-cased, unique, never shown to the customer, who logs in with
   the username. Outside production a fixed local placeholder keeps tests/dev working.
5. **New Supabase project**: `.env` rewritten with four placeholders (URL, publishable key, secret/service-role
   key, pooler DATABASE_URL); all old-project values removed; the old project is untouched. The server refuses a
   placeholder in any of the four. Migrations apply on first start. The new project did not yet exist in the
   account's project list during this session.
6. **Windows launcher**: `start.ps1` sets `NODE_ENV=production` itself (`-Dev` = development) and warns if the
   server reports another mode; `.env` must not select another mode; processes recorded with executable + start
   time, `stop.ps1` stops only a matching pid and cleans up an embedded-postgres child from `-Dev`; `status.ps1`
   shows the server mode; new `owner.ps1` (compiled `bootstrapOwner.js`, `--env-file=.env`, production;
   `-Username/-IdentityEmail`, `-ShowAdminUrl`); npm scripts `owner:create`, `owner:url`, `verify:supabase`.
7. **Client address**: docs and tests now state that trusting a proxy hop does not authenticate
   `cf-connecting-ip`; the loopback bind does, and production refuses the headers on any other `HOST`.
8. **Verifier**: identity policy as production (`INTERNAL_IDENTITY_DOMAIN` or `VERIFY_IDENTITY_EMAIL`
   plus-addressing); new checks: anonymous sign-in rejected only on `anonymous_provider_disabled`, bookmark only for
   the owner, and the pilot workflow over the admin API as the MFA-verified owner (create tester, first-login
   activation once under two simultaneous logins, later login keeps the clock, only assigned engines listed/callable,
   history isolation + persistence across logout/login, renewal idempotency, engine change, rename, expiration,
   disable).

## 3. Verified in this session (PC; embedded PostgreSQL + in-memory auth double – NOT Supabase)

| check | result |
|---|---|
| type checks (frontend, server, scripts) | clean |
| server tests, 12 files | 61/61 (56 existing incl. PR #8's, 5 new pilot tests) |
| config + engine + equivalence files (rerun after the identity change) | 17/17 (353 s under another session's CPU load) |
| Playwright, desktop + Pixel 7 | 8/8 (play/save/reload/history; no dashboard link, 404 for guessed owner paths; owner creates a tester through the new form; expiry locks the open tab) |
| production build + bundle audit | pass, 5 files, 391 KB, no engine code |
| verifier self-check (`--memory`) | PASS 26 / FAIL 0 / SKIP 1 (sign-up has no memory equivalent) |
| launcher dry run (`start.ps1 -Dev` through a real Quick Tunnel) | address obtained, server bound to 127.0.0.1, `/readyz` 200 via the tunnel, process records with exe + start time, `stop.ps1` stopped both, `owner.ps1` refused the placeholder `.env` |

## 4. Blocked (needs the owner)

Nothing has run against Cheatcode21 with real credentials yet (the schema is applied, the public values are in): the live verifier, the production start, the owner account, the
1/2/4-tester latency run and the phone checklist. The identity e-mail path has been exercised against the in-memory
double only; Supabase's own e-mail validation is checked by the verifier's first line.

## 5. Exact remaining steps

1. Done after the round: the project is **Cheatcode21** (ref `laotaldvsqcmufgrrvci`, org "P$", us-east-1); its auth
   settings already read sign-ups disabled / e-mail only / confirmation off; the schema was applied through the
   Supabase connector and the URL + publishable key written into `.env`.
2. Edit `C:\Users\rania\Desktop\game-hosted\.env`: replace the two remaining `PLACEHOLDER` values (secret key,
   pooler `DATABASE_URL` with the password – paste the whole copied URI) (optionally `VERIFY_IDENTITY_EMAIL=<an
   address you control>`; `INTERNAL_IDENTITY_DOMAIN` only if you own a domain).
3. `npm run verify:supabase` → `FAIL 0`.
4. `.\deploy\windows\start.ps1` → note the address; `.\deploy\windows\owner.ps1 -Username <you> -IdentityEmail <address you control>`
   in your own terminal → password once + dashboard bookmark; sign in there, enrol the authenticator.
5. Create 4 testers; `LATENCY_ACCOUNTS=… npx tsx scripts/hosted/latency.ts --base https://<address> --decks 1 --think 2500`
   with 1, 2 and 4 accounts; paste p50/p95/errors into `HANDOFF.md`.
6. Phone checklist (`WINDOWS-TUNNEL.md` §10) on cellular data; paste results into `HANDOFF.md`.

## 6. Commands

```
.\deploy\windows\start.ps1            # quick tunnel + production server (prints the https address)
.\deploy\windows\status.ps1           # pids, address, readiness, server mode
.\deploy\windows\stop.ps1             # stop both
.\deploy\windows\start.ps1 -Build     # rebuild first
.\deploy\windows\owner.ps1 -Username <you> -IdentityEmail <addr>   # once
.\deploy\windows\owner.ps1 -ShowAdminUrl                            # the bookmark
npm run verify:supabase               # live checks against the project in .env
```
