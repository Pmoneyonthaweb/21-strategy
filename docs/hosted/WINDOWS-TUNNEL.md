# Hosting 52 Private on this Windows PC behind a Cloudflare Tunnel

The production server runs on the PC, bound to `127.0.0.1:3000`, with the real Supabase project for
authentication and data and the engines in server-side worker threads. `cloudflared` opens an outbound-only
connection to Cloudflare, which terminates HTTPS and forwards requests to the local port. Nothing on the PC is
exposed to the LAN or the internet except through that tunnel; no router port-forwarding and no inbound firewall
rule is needed.

```
phone / browser --HTTPS--> Cloudflare edge --tunnel--> cloudflared.exe (this PC) --http--> node 127.0.0.1:3000
                                                                                           |--> Supabase (Postgres + Auth)
```

Everything below runs from the worktree `C:\Users\rania\Desktop\game-hosted` in PowerShell.

## 1. One-time preparation (done on 2026-10-19)

* `cloudflared` 2026.10.1 installed with `winget install --id Cloudflare.cloudflared` (`C:\Program Files (x86)\cloudflared\cloudflared.exe`).
* `npm run build:hosted` built `dist/` (client) and `server/dist/` (server bundle). Rebuild after every code change
  (`.\deploy\windows\start.ps1 -Build` does it before starting).
* `.env` written in the worktree root (git-ignored, NTFS permissions: only the user account and SYSTEM). It
  contains the Supabase URL, the publishable key, a locally generated `SESSION_SECRET`, `HOST=127.0.0.1`,
  `TRUST_PROXY=1`, the Cloudflare client-address headers, and **two placeholders** that only the owner can fill.
* Server options added for this mode: `HOST` (bind address), `CLIENT_IP_HEADER` and `CLIENT_REGION_HEADER`
  (honoured only when `TRUST_PROXY ≥ 1`).

## 2. Fill in the two secrets (never in chat)

Open `C:\Users\rania\Desktop\game-hosted\.env` in an editor and replace the two `PLACEHOLDER` values:

| line | where to get it |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → project `52-private` → Project Settings → API Keys → a *secret* key (`sb_secret_…`), or the legacy `service_role` JWT. |
| `DATABASE_URL` | Dashboard → **Connect** (top bar) → *Session pooler* → copy the URI and replace `[YOUR-PASSWORD]` with the database password. If you do not know it: Project Settings → Database → *Reset database password*. |

Keep the file's permissions as they are (`icacls .env` must list only `rania:(R,W)` and `SYSTEM:(F)`).
`start.ps1` refuses to start while a `PLACEHOLDER` remains and never prints the file.

Also in the Supabase dashboard (Authentication → Sign In / Providers): **Allow new users to sign up: OFF**,
every provider except e-mail OFF, **Confirm e-mail: OFF**.

## 3. Start, stop, status

```powershell
.\deploy\windows\start.ps1          # quick tunnel + production server; prints the https address
.\deploy\windows\status.ps1         # pids, address, readiness through the tunnel and locally
.\deploy\windows\stop.ps1           # stops both (by recorded pid only)
.\deploy\windows\start.ps1 -Build   # rebuild first (after a git pull or code change)
```

`start.ps1` does, in order: refuses to run twice; checks `.env`; starts
`cloudflared tunnel --url http://127.0.0.1:3000` and waits for the `https://<words>.trycloudflare.com` address in
its output; writes it to `deploy\windows\run\origin.txt`; exports `APP_ORIGIN=<that address>`, `HOST=127.0.0.1`,
`TRUST_PROXY=1`, `CLIENT_IP_HEADER=cf-connecting-ip`, `CLIENT_REGION_HEADER=cf-ipcountry` (environment
variables win over the env file); starts `node --env-file=.env server\dist\index.js`; waits for
`http://127.0.0.1:3000/readyz`; prints the address and the server's `listening` line (which shows
`cookieSecure: true`, `adminMfaRequired: true`, `host: 127.0.0.1`, `authProvider: supabase`). Logs:
`deploy\windows\run\app.log`, `app.err.log`, `tunnel.err.log`.

To keep it running the PC must stay on and awake (current power plan: never sleep on AC). Closing the PowerShell
window does not stop the processes; `stop.ps1` does. The processes do not survive a reboot – run `start.ps1` again
(a Windows service / scheduled task is the named-tunnel step, section 6).

## 4. What a Quick Tunnel restart means

* Every `start.ps1` (or any cloudflared restart) gets a **new random address**. The old address stops working
  immediately; customers need the new link. `APP_ORIGIN` is set automatically to the new address, so CSRF checks
  and cookies match it.
* Sessions do not carry over: the session cookie belongs to the old origin, so everyone signs in again on the new
  address. Accounts, subscriptions, history and login records are unaffected (they live in Supabase).
* The identity domain for new accounts is pinned (`INTERNAL_IDENTITY_DOMAIN`), so account creation behaves the same
  whatever the tunnel address is.
* Quick tunnels have no uptime guarantee, no account behind them and may be rate-limited by Cloudflare; they are
  for testing. A named tunnel on a domain (section 6) is the stable option.

## 5. Client address through the tunnel (verified)

cloudflared is the single trusted proxy hop (`TRUST_PROXY=1`). Cloudflare sets `Cf-Connecting-Ip` and
`Cf-Ipcountry` to the connecting client's address and country and overwrites any client-supplied value; the server
reads them only because `TRUST_PROXY ≥ 1`, else it falls back to the socket address. Login records therefore show
the phone's carrier address and country, not `127.0.0.1`. Direct requests to `127.0.0.1:3000` with forged headers
(only possible from the PC itself) are recorded as `127.0.0.1`. Tests: `server/test/presence.test.ts`
("client address behind a trusted proxy").

## 6. Named tunnel for a stable address (prepared, not yet created)

Requires a free Cloudflare account and a domain whose DNS is on Cloudflare (a registered domain costs money; the
tunnel itself is free).

```powershell
cloudflared tunnel login                       # browser: pick the zone (domain)
cloudflared tunnel create 52private            # prints the tunnel UUID and writes %USERPROFILE%\.cloudflared\<UUID>.json
Copy-Item deploy\windows\named-tunnel.example.yml $env:USERPROFILE\.cloudflared\config.yml   # then edit hostname + UUID
cloudflared tunnel route dns 52private play.example.com
.\deploy\windows\start.ps1 -Named 52private -Origin https://play.example.com
```

For unattended operation install the tunnel as a Windows service (`cloudflared service install`, run as
administrator; it reads the same `config.yml`) and start only the app with
`.\deploy\windows\start.ps1 -NoTunnel -Origin https://play.example.com`. Switching from the quick tunnel to a
named one changes `APP_ORIGIN` only; `.env` stays the same.

## 7. First production start and verification from a phone (cellular data)

1. `.\deploy\windows\start.ps1` → note the address.
2. Live Supabase checks from the PC: `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts`
   must end `FAIL 0` (its sign-up line must say `signup_disabled`). If account creation reports an invalid
   e-mail, change `INTERNAL_IDENTITY_DOMAIN` in `.env` to a subdomain of a domain you own and restart.
3. Owner: `npm run bootstrap:owner -- --username <you>` (reads `.env`; prints the password once). On the phone:
   open the address, sign in, Menu → Dashboard → Settings → enrol the authenticator (MFA) → set the Instagram
   handle.
4. Checklist on the phone, cellular data only (Wi-Fi off):
   * login as owner; dashboard reachable only after the TOTP code;
   * create a Regular (Daily) customer in the dashboard; copy the one-time password;
   * sign in as that customer in a private tab: the countdown starts at 24:00:00 on first login (server clock);
   * play a few cards: recommendations arrive; "Saved" appears; reload restores the game; History lists it;
   * dashboard → account → Login records: the entry shows the carrier's public address and country code, not
     127.0.0.1 (section 5);
   * engine permissions: the customer's `/api/me` lists only engine A; the dashboard can grant Premium (B) or
     Experimental (C + B) and the game offers them after a reload;
   * renew the customer by one day: the countdown jumps; expire it: the open game locks with the expired message
     and history stays readable; renew again: play resumes;
   * presence: the dashboard shows the phone as connected while the game is open, "connection lost" ≈ 90 s after
     airplane mode.
5. Paste results into `HANDOFF.md`. Until these pass, the app is not launch-ready.

## 8. Limits of this hosting

* One PC, one process: no failover; a reboot or a Windows update stops the service until `start.ps1` runs.
* Upload bandwidth of the home connection and the PC's CPU (`ENGINE_WORKERS=2` leaves cores for the owner's own
  use; raise after measuring with `scripts/hosted/latency.ts --base <address>`).
* Supabase Free pauses the project after about a week without activity; the dashboard restores it.
* The quick tunnel address changes on every start (section 4).
