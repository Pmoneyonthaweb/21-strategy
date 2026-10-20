# Prompt for ChatGPT – results of the last session (paste as one message, nothing to attach)

Here is what another assistant (Claude) just finished on my private card-game subscription site "52 Private"
(repo Pmoneyonthaweb/21-strategy, branch hosted/52-private). Read it and tell me (1) whether anything in this
pilot setup is unsafe or fragile for a one-person operation, (2) what I should double-check before I invite the
first tester, and (3) a short operator walkthrough of my remaining steps. Never ask me to paste secrets or passwords.

THE TASK I GAVE
Finish a working private test setup for fewer than five testers on my Windows PC with a Cloudflare Quick Tunnel
and a NEW Supabase project. Testers log in with a username and password I create in the admin dashboard and see
only the engines I assign (one opens directly, several as tabs), with the game controls, history and a countdown.
No customer access codes, no remote logout-all, no device limits. Simple admin: username, password with a generator,
engine checkboxes, hours; create / rename / reset password / change engines / add time or set an expiration /
enable-disable / see status. Integrate the private owner URL from PR #8. Keep the subscription rules (clock starts at
the first login, exactly once; server clock; backend enforcement; renewals extend from the later of expiry and now
and never apply twice). Connect the new project without mixing credentials; stable private identities; do not invent
an identity domain under someone else's domain. Finish the Windows hosting corrections. Verify what can be verified.

WHAT WAS DONE
1. PR #8 merged: the dashboard opens only from a private /owner/<random> bookmark, no menu link, /admin gives 404,
   owner login + MFA still required on every admin API call; the owner bootstrap prints the bookmark.
2. Dashboard rewritten for the pilot: New account = username, password (+ Generate; empty = generated on the
   server), engine checkboxes, hours. Account panel: status and time left, Add time, Set expiration, Start now,
   engines, Rename, Reset password, Disable/Enable; logins (address + country), connection and change log behind
   "Show records". Removed from the UI: device limit, revoke sessions, presets, payment reference, note. Passwords
   are shown once and never stored readable.
3. Server: creating an account needs only username, engines and hours (custom plan, activation at the first login);
   optional private identity e-mail; PATCH with a new username renames (unique, reserved names refused, audited).
4. Identity policy: production never derives an identity domain from the tunnel/hosting hostname (the earlier
   id.52private.trycloudflare.com value was wrong and is removed). Either I set INTERNAL_IDENTITY_DOMAIN to a domain
   I own, or every account is created with a private e-mail address I control, entered once in the admin form
   (testers still log in with the username and never see it; no mail is sent).
5. New Supabase project wiring: the protected .env (NTFS permissions: my account + SYSTEM only) now has four
   placeholders (URL, publishable key, secret/service-role key, pooler database URL); every old-project value was
   removed so nothing can be mixed; the old project is untouched; the server refuses placeholders; migrations are
   applied on first start. The new project did not exist yet during the session.
6. Windows launcher: start.ps1 sets NODE_ENV=production itself (so an inherited terminal variable can never select
   development mode), binds to 127.0.0.1:3000, records each process with its executable path and start time so
   stop.ps1 never kills a recycled pid; status.ps1 shows the server mode; owner.ps1 runs the compiled
   bootstrapOwner.js with --env-file=.env as production (-Username/-IdentityEmail, -ShowAdminUrl); npm scripts
   owner:create, owner:url, verify:supabase use --env-file.
7. Client address: docs and tests now say that trusting a proxy hop does not authenticate the Cloudflare header;
   the loopback bind does (cloudflared on the same machine is the only possible client), and production refuses the
   headers on any other bind address.
8. Live verifier extended: identity policy as in production (configured domain or a plus-addressed variant of an
   address I control, deleted afterwards); anonymous sign-in must be rejected with anonymous_provider_disabled;
   public sign-up with signup_disabled; and the whole pilot workflow over the admin API as the MFA-verified owner:
   create tester, first-login activation once under two simultaneous logins, later login keeps the clock, only
   assigned engines listed/callable, history isolation (404 for another account) and persistence across
   logout/login, renewal idempotency (+1 h once), engine change, rename, expiration, disable.

WHAT WAS VERIFIED (on the PC with an embedded PostgreSQL and an in-memory auth double – NOT Supabase)
- Type checks clean. Server tests 61/61 in 12 files (56 existing incl. PR #8's, 5 new pilot tests); config + engine + equivalence rerun 17/17.
- Playwright 8/8 (desktop + Pixel 7): play/save/reload/history; no dashboard link and 404 for guessed owner paths;
  owner creates a tester through the new form; expiry locks the open tab.
- Production build + browser bundle audit: 5 files, 391 KB, no engine code.
- Verifier self-check against the in-memory double: PASS 26 / FAIL 0 / SKIP 1.
- Launcher dry run through a real Quick Tunnel in development mode: address obtained, server bound to 127.0.0.1,
  /readyz 200 through the tunnel, process records written, stop.ps1 stopped both, owner.ps1 refused the placeholder
  .env as intended.

WHAT IS STILL BLOCKED (needs me)
Nothing has run against Cheatcode21 with real credentials yet: the live verifier, the production start, the owner account, the
1/2/4-tester latency measurement and the phone checklist.

MY REMAINING STEPS AS WRITTEN BY CLAUDE
1. Done: the project is Cheatcode21 (ref laotaldvsqcmufgrrvci, us-east-1); sign-ups are disabled, e-mail provider
   only, confirmation off; Claude applied the schema through the Supabase connector (11 tables, RLS on, API roles
   revoked, nothing exposed through the Data API) and wrote the URL and publishable key into .env.
2. Fill the two remaining PLACEHOLDER values in .env: the secret key and the pooler database URL with the password
   (optionally VERIFY_IDENTITY_EMAIL = an address I control; INTERNAL_IDENTITY_DOMAIN only if I own a domain).
3. npm run verify:supabase → must end FAIL 0.
4. .\deploy\windows\start.ps1 → note the address; .\deploy\windows\owner.ps1 -Username <me> -IdentityEmail <my address>
   in my own terminal → password once + dashboard bookmark; sign in there and enrol the authenticator.
5. Create 4 testers and run the latency script through the tunnel with 1, 2 and 4 accounts; record p50/p95/errors.
6. Phone checklist on cellular data: owner login with the code, tester login, single engine opens directly,
   countdown starts at the first login and does not reset on re-login, play/save/reload/history, login record shows
   the carrier address and country, engine change shows tabs, expiry locks and history stays, add time restores,
   disable signs out, enable restores.
