# Hosting 52 Private on this Windows PC behind a Cloudflare Tunnel (pilot for fewer than five testers)

The production server runs on the PC, bound to `127.0.0.1:3000`, with a Supabase project for authentication and
data and the engines in server-side worker threads. `cloudflared` opens an outbound-only connection to Cloudflare,
which terminates HTTPS and forwards requests to the local port. Nothing on the PC is exposed to the LAN or the
internet except through that tunnel; no router port-forwarding and no inbound firewall rule is needed.

```
phone / browser --HTTPS--> Cloudflare edge --tunnel--> cloudflared.exe (this PC) --http--> node 127.0.0.1:3000
                                                                                           |--> Supabase (Postgres + Auth)
```

Everything below runs from the worktree `C:\Users\rania\Desktop\game-hosted` in PowerShell. The PC must stay on
and awake (current power plan: never sleep on AC).

## 1. What is already in place

* `cloudflared` 2026.10.1 (`C:\Program Files (x86)\cloudflared\cloudflared.exe`).
* Scripts in `deploy\windows\`: `start.ps1`, `stop.ps1`, `status.ps1`, `owner.ps1`, shared `common.ps1`, a
  named-tunnel template. `start.ps1` sets `NODE_ENV=production` itself (an inherited terminal variable can never
  select development mode), binds to the loopback address, and records each started process with its executable
  path and start time so `stop.ps1` never kills a recycled pid.
* `.env` in the worktree root: git-ignored, NTFS permissions limited to your account and SYSTEM, with everything
  set except the four Supabase values of the **new** project (section 2). Production requirements that the server
  enforces at start: Secure cookies, owner MFA, the real Supabase provider, an https origin, no placeholders, and
  the client-address headers only together with the loopback bind.
* Build outputs `dist\` (browser) and `server\dist\` (server, engine worker, `bootstrapOwner.js`, `migrate.js`,
  migrations). Rebuild after a code change: `.\deploy\windows\start.ps1 -Build`.

## 2. Connect the new Supabase project (one-time, done by you)

1. In the Cheatcode21 dashboard, **Authentication → Sign In / Providers**: *Allow new users to sign up* OFF,
   *Allow anonymous sign-ins* OFF, every provider except E-mail OFF, *Confirm e-mail* OFF. (Its public settings
   already read exactly that on 2026-10-20; the verifier proves it with the provider's own error codes.)
2. Open `C:\Users\rania\Desktop\game-hosted\.env` in an editor and replace the two remaining `PLACEHOLDER`
   values (the URL and the publishable key are already in), both from Cheatcode21 – never from another project:

   | line | where in the dashboard |
   |---|---|
   | `SUPABASE_URL` | already set (`https://laotaldvsqcmufgrrvci.supabase.co`) |
   | `SUPABASE_ANON_KEY` | already set (the publishable key) |
   | `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API Keys → secret key (`sb_secret_…`) or legacy service_role key |
   | `DATABASE_URL` | Connect (top bar) → Session pooler URI with the database password filled in – replace the whole line with the copied URI |

3. Decide the identity policy (how accounts exist inside Supabase Auth; testers never see this):
   * You own a domain → set `INTERNAL_IDENTITY_DOMAIN=id.yourdomain.com`; opaque identities are generated.
   * You do not → leave it unset. The admin form then asks for a **private sign-in identity e-mail** per account (a
     real address you control, e.g. yours with `+tester1`), and the owner bootstrap takes `-IdentityEmail`. No mail
     is ever sent; customers log in with the username and password only. The server refuses to invent an identity
     under the tunnel's or anyone else's domain.
   * Optional: `VERIFY_IDENTITY_EMAIL=you@example.com` lets the live verifier create its throw-away accounts
     (plus-addressed, deleted at the end).
4. Keep the file's permissions (`icacls .env` lists only `rania:(R,W)` and `SYSTEM:(F)`). Never paste these values
   anywhere else. `start.ps1`, `owner.ps1` and the verifier read the file; none of them prints it.
5. Database schema: the server applies the version-controlled migrations (`server\dist\migrations`) on its first
   start under an advisory lock; `owner.ps1` does the same. Nothing has to be run by hand.

The project is **Cheatcode21** (ref `laotaldvsqcmufgrrvci`, organisation "P$", region us-east-1). On 2026-10-20 the
schema (`0001_init.sql`: 11 tables in schema `app`, RLS on with no policies, API roles revoked, presets and site
config seeded, migration recorded) was applied to it through the Supabase connector, and `SUPABASE_URL` and the
publishable key were written into `.env`; only the secret key and the database URL remain for you. The old project
(`52-private`, ref `xtvsbnfswyfqjrvqfbau`, organisation AlgoMarket) is left untouched and is no longer used.

## 3. Start, check, stop

```powershell
.\deploy\windows\start.ps1          # quick tunnel + production server; prints the https address
.\deploy\windows\status.ps1         # pids, address, readiness through the tunnel and locally, server mode
.\deploy\windows\stop.ps1           # stops both (only the processes it started)
.\deploy\windows\start.ps1 -Build   # rebuild first (after a git pull or code change)
```

`start.ps1`, in order: refuses to run twice; checks `.env` (no placeholders, no other mode); starts
`cloudflared tunnel --url http://127.0.0.1:3000` and waits for the `https://<words>.trycloudflare.com` address in
its output; writes it to `deploy\windows\run\origin.txt`; exports `NODE_ENV=production`, `APP_ORIGIN=<address>`,
`HOST=127.0.0.1`, `TRUST_PROXY=1`, `CLIENT_IP_HEADER=cf-connecting-ip`, `CLIENT_REGION_HEADER=cf-ipcountry`
(environment variables win over the env file); starts `node --env-file=.env server\dist\index.js`; waits for
`http://127.0.0.1:3000/readyz`; prints the address and the server's `listening` line, which must show
`"env":"production"`, `cookieSecure: true`, `adminMfaRequired: true`, `host: 127.0.0.1`, `authProvider: supabase`.
Logs: `deploy\windows\run\app.log`, `app.err.log`, `tunnel.err.log`.

Closing the PowerShell window does not stop the processes; `stop.ps1` does. They do not survive a reboot – run
`start.ps1` again. (`start.ps1 -Dev` runs the in-memory development stack through a tunnel for a dry run without
Supabase; its embedded database child is cleaned up by `stop.ps1`.)

## 4. What a Quick Tunnel restart means

* Every `start.ps1` (or any cloudflared restart) gets a **new random address**. The old link stops working
  immediately; testers need the new link. `APP_ORIGIN` follows automatically, so CSRF checks and cookies match.
* Testers sign in again on the new address (the session cookie belongs to the old origin). Their accounts,
  engine permissions, subscription expiration and saved history live in Supabase and are unchanged; the countdown
  continues from the same expiration.
* The owner bookmark's path stays the same but its host changes with the address: `owner.ps1 -ShowAdminUrl`
  prints the current full link while the site is running.
* Quick tunnels have no uptime guarantee and may be rate-limited; they are for this pilot. A named tunnel on a
  domain in a Cloudflare account (section 7) gives a stable link later. Nothing paid is required for the pilot.

## 5. Owner account and the private dashboard

```powershell
.\deploy\windows\owner.ps1 -Username <you> -IdentityEmail <an address you control>   # once; -IdentityEmail not needed with INTERNAL_IDENTITY_DOMAIN
.\deploy\windows\owner.ps1 -ShowAdminUrl                                               # bookmark, any time (no database access)
```

`owner.ps1` runs the compiled `server\dist\bootstrapOwner.js` with `--env-file=.env` and `NODE_ENV=production`.
It prints the owner password **once** and the private dashboard bookmark (`https://<address>/owner/<random>`).
Run it in your own terminal so the password reaches only you. There is no dashboard link in any menu; `/admin`
and guessed paths return 404; the link is an entry point, not a credential – the dashboard still requires the
owner login and, in production, an authenticator code (enrol it on the first visit: Settings → Two-factor
authentication).

## 6. Creating testers and managing access (dashboard → Testers)

* **New account**: username, password (type one or press *Generate*; empty = generated on the server), the
  private identity e-mail when the server asks for one, engine checkboxes, hours of access. The password is shown
  once with a Copy button and never again; it is kept only inside Supabase Auth.
* The hours start at the tester's **first successful login** (server clock), exactly once, also under simultaneous
  logins; later logins, reloads and server restarts never reset it. Until then the row says "waiting for first
  login".
* **Open** an account: *Add time* (hours; extends the later of the current expiration and now; a repeated click
  never adds twice), *Set expiration* (absolute), *Start now* (for a not-yet-activated account), engine checkboxes
  → *Save engines* (the tester's next request sees the new set), *Rename*, *Reset password* (shown once; signs
  the tester out everywhere), *Disable / Enable account*. *Show records* opens the login records (address and
  country as reported by the tunnel), connection status and the change log.
* At expiration the tester's engine requests stop, the game is replaced by the expired-access screen, and their
  history stays readable; adding hours or setting a new expiration restores play.
* Testers see only the engines you assigned; one engine opens directly, several show small tabs. They can sign
  out from the menu. No remote "sign out everywhere" and no device limits exist in this pilot.

## 7. Client address through the tunnel (and why it can be trusted here)

Cloudflare sets `Cf-Connecting-Ip` and `Cf-Ipcountry` to the connecting client's address and country and
overwrites any client-supplied value. The server reads them because `CLIENT_IP_HEADER` / `CLIENT_REGION_HEADER`
are configured **and** the server listens on the loopback address only: trusting a proxy hop (`TRUST_PROXY=1`)
does not by itself authenticate a header – anyone who could reach the port directly could set it. What makes the
header authoritative is the boundary: with `HOST=127.0.0.1`, cloudflared on this PC is the only possible client,
and the server refuses to start in production with the headers configured on any other bind address. Login records
therefore show the tester's carrier address and country, not `127.0.0.1`. Verified through a real tunnel in
`HANDOFF.md`; unit tests in `server/test/config.test.ts` and `presence.test.ts`.

## 8. Named tunnel for a stable address (later, after the pilot)

Needs a free Cloudflare account and a domain whose DNS is on Cloudflare (the domain costs money; the tunnel is free).

```powershell
cloudflared tunnel login
cloudflared tunnel create 52private
Copy-Item deploy\windows\named-tunnel.example.yml $env:USERPROFILE\.cloudflared\config.yml   # edit hostname + UUID
cloudflared tunnel route dns 52private play.example.com
.\deploy\windows\start.ps1 -Named 52private -Origin https://play.example.com
```

For unattended operation install the tunnel as a Windows service (`cloudflared service install`) and start only
the app with `.\deploy\windows\start.ps1 -NoTunnel -Origin https://play.example.com`. `.env` stays the same.

## 9. Verification order once the four values are in

1. `npm run verify:supabase` → the summary line must end `FAIL 0`. It exercises the real project: account
   creation, username login, generic errors, first-login activation (also two simultaneous logins), engine
   visibility and refusal through the API, history isolation and persistence across logout/login, renewal
   idempotency, engine changes, rename, expiration, disabling, public sign-up (`signup_disabled`), anonymous
   sign-in (`anonymous_provider_disabled`), owner MFA and the private bookmark. Development authentication and
   in-memory storage never count: this runs against Supabase only.
2. `.\deploy\windows\start.ps1`, then `.\deploy\windows\owner.ps1 -Username … -IdentityEmail …` in your terminal.
3. Concurrency: create 4 testers, put their logins in the environment (never in a file that is committed) and run
   `npx tsx scripts/hosted/latency.ts --base https://<address> --decks 1 --think 2500` with `LATENCY_ACCOUNTS`
   set to 1, 2 and 4 accounts; paste the p50/p95/errors into `HANDOFF.md`.
4. Phone checklist (section 10).

## 10. Phone checklist (cellular data, Wi-Fi off) – what no script can test

1. Open the address; the login page shows the site name; sign in as the owner → authenticator code → the game
   opens (owner has every engine, so engine tabs are visible).
2. Open the bookmark from `owner.ps1 -ShowAdminUrl`; the dashboard loads after the code; create a tester with one
   engine and 24 hours; copy the password.
3. In a private tab sign in as the tester: no engine tabs, the engine opens directly, the countdown reads
   24:00:00 and starts now; play five cards: recommendations arrive, "Saved" appears; reload: the board is back;
   Menu → History lists the game; Menu → Sign out works.
4. Dashboard → the tester's row shows the engine, "active", the time left, "Connected"; Open → Show records: the
   login shows the carrier's public address and a country code, not 127.0.0.1.
5. Dashboard → Save engines with a second engine → the tester reloads and sees two tabs. Set the expiration to a
   minute ago → the tester's next card shows "Your access has expired", History still opens. Add 1 hour → play
   resumes. Disable account → the tester is signed out and cannot play; Enable → can sign in again.
6. Sign out and back in on the phone twice: the countdown continues from the same expiration (no reset).
7. Paste what you saw into `HANDOFF.md`. Until these pass, the pilot is not ready for testers.

## 11. Limits of this hosting

* One PC, one process: a reboot or a Windows update stops the site until `start.ps1` runs again.
* Upload bandwidth of the home connection and the PC's CPU (`ENGINE_WORKERS=2`; measure before raising).
* Supabase Free pauses an idle project after about a week; the dashboard restores it.
* The quick tunnel address changes on every start (section 4).
