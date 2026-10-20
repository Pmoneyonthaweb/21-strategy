# Prompt for ChatGPT – results of the last session (paste as one message, nothing to attach)

Here is what another assistant (Claude) just finished on my private card-game subscription site "52 Private"
(repo Pmoneyonthaweb/21-strategy, branch hosted/52-private). Read it and then tell me (1) whether anything in
this setup is unsafe or fragile for a one-person operation, (2) what I should double-check before I go live,
and (3) a simple operator walkthrough of my remaining steps. Never ask me to paste secrets or passwords.

THE TASK I GAVE
Switch the immediate hosting plan to my Windows PC + the existing Supabase Free project + Cloudflare Tunnel.
Run the existing production app on the PC with real Supabase authentication and the engines server-side only,
bind the app to localhost, keep secure cookies and owner MFA, verify client-IP handling through the tunnel,
start with a free Quick Tunnel, set APP_ORIGIN to its real https address and explain what a tunnel restart does
to that address, prepare a named tunnel, give simple start/stop commands, verify login / owner creation /
subscriptions / history / engine permissions from my phone on cellular data, keep credentials in protected local
configuration and never in chat.

WHAT WAS DONE
1. Server (Node 22/24, Express 5, TypeScript): new options HOST (bind address), CLIENT_IP_HEADER and
   CLIENT_REGION_HEADER. These Cloudflare headers (cf-connecting-ip, cf-ipcountry) are honoured only when
   TRUST_PROXY >= 1 (cloudflared is that one hop); otherwise the socket address is used, so a direct client cannot
   forge them. Login records now store the country code. The start-up log line prints host, trusted hops and the
   header. Tests were added for both.
2. cloudflared 2026.10.1 installed with winget.
3. Scripts in deploy/windows: start.ps1 starts the Quick Tunnel, waits for its https://<words>.trycloudflare.com
   address, exports APP_ORIGIN=<that address>, HOST=127.0.0.1, TRUST_PROXY=1 and the two headers, starts
   "node --env-file=.env server\dist\index.js", waits for /readyz and prints the address. Options: -Named <tunnel>
   -Origin https://host (stable address), -NoTunnel -Origin ... (tunnel as a Windows service), -Dev (in-memory
   stack), -Build. stop.ps1 and status.ps1 exist. A named-tunnel config template is included.
4. Protected configuration: a git-ignored .env in the worktree whose NTFS permissions allow only my user account
   and SYSTEM. It holds NODE_ENV=production, the Supabase URL and publishable key, a locally generated session
   secret, HOST=127.0.0.1, TRUST_PROXY=1, the two headers, a pinned internal identity domain (so the changing
   tunnel address never changes how accounts are created), ENGINE_WORKERS=2, and TWO PLACEHOLDERS that only I can
   fill: SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL. start.ps1 refuses to run while a placeholder remains and
   never prints the file. Production mode forces Secure cookies and owner MFA; the server refuses to start
   otherwise.
5. Production build done (client dist/ and server bundle server/dist/).
6. Docs: a runbook WINDOWS-TUNNEL.md (secrets, start/stop, quick-tunnel restart semantics, named tunnel, client
   address handling, phone checklist), plus updates to the handoff, deployment and architecture docs.

WHAT WAS VERIFIED (through a real Cloudflare Quick Tunnel, using the in-memory development stack so no secrets
were needed)
- start.ps1 obtained the tunnel address in seconds; the server reported host 127.0.0.1, trustProxy 1,
  clientIpHeader cf-connecting-ip.
- Windows confirms port 3000 listens on 127.0.0.1 only.
- GET /readyz and GET / through the public trycloudflare.com address: 200 and 200.
- Customer and owner logins through Cloudflare: 200, cookie HttpOnly; SameSite=Lax (Secure is forced in
  production mode).
- The login record of the tunnelled login shows my PC's public IP and region "US", identical to what Cloudflare's
  own /cdn-cgi/trace reported for the same connection, not 127.0.0.1.
- /api/admin/diagnostics without a session: 401.
- stop.ps1 / status.ps1: both processes stopped, port released.
- Type checks clean. Server test suite 58/58 (48 fast tests in 27 s; engine and equivalence tests 10/10 in
  328 s while another process loaded all CPU cores). One hiccup: a stale embedded-postgres process from an
  interrupted run made the test runner report "no test files found" until it was stopped.

QUICK TUNNEL SEMANTICS (as documented)
Every start gets a new random address; the old one dies immediately; APP_ORIGIN follows automatically; sessions
do not carry over (the cookie belongs to the old origin), but accounts, subscriptions, history and login records
live in Supabase and are unaffected. No uptime guarantee and possible rate limits: testing only. The named tunnel
(stable hostname on a domain in a Cloudflare account) is prepared but not created.

WHAT IS STILL BLOCKED (on the two secrets only I can enter)
- Production start, the live Supabase verifier, owner bootstrap, the phone/cellular checklist, and any deployed
  latency measurement. The pinned identity domain (id.52private.trycloudflare.com) has not been tested against
  Supabase's e-mail validation; fallback is a subdomain of a domain I own.

MY REMAINING STEPS AS WRITTEN BY CLAUDE
1. Edit .env and replace the two PLACEHOLDER values (service-role / secret key from Project Settings -> API Keys;
   session-pooler URI with the database password from the Connect panel).
2. Supabase Authentication: sign-ups OFF, only the e-mail provider, confirm e-mail OFF.
3. Run "node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts" and require FAIL 0 (its sign-up line
   must say signup_disabled).
4. Run ".\deploy\windows\start.ps1" and note the address.
5. Run "npm run bootstrap:owner -- --username <me>" in my own terminal (password shown once); sign in on the
   phone, enrol the authenticator, set the Instagram handle.
6. Phone checklist on cellular data: owner login with MFA, create a Daily customer, countdown starts at first
   login, play / save / reload / restore / history, login record shows the carrier's address and country, engine
   permissions (Regular = A only; Premium = B; Experimental = C + B), expire and renew, presence across tabs.
7. Until those pass the app is not launch-ready.
