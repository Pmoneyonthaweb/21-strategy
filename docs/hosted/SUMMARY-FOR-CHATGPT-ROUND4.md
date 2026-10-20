# 52 Private – round 4 (2026-10-19): hosting on the Windows PC behind a Cloudflare Tunnel

Self-contained summary for another assistant. Repo `Pmoneyonthaweb/21-strategy`, branch **`hosted/52-private`**,
worktree `C:\Users\rania\Desktop\game-hosted`. Whole-product overview: `README-FOR-CHATGPT.md`; status file:
`HANDOFF.md`; this round's runbook: `WINDOWS-TUNNEL.md`.

## 1. The brief

Switch the immediate hosting plan to the owner's Windows PC + the existing Supabase Free project + Cloudflare
Tunnel. Bind the production app to localhost, keep secure cookies and owner MFA, verify client-IP handling through
the tunnel, start with a free Quick Tunnel (explain what a restart does to its address), prepare a named tunnel,
provide simple start/stop commands, verify the workflow from a phone on cellular data, keep credentials in protected
local configuration and never in chat.

## 2. What was done

1. **Server**: new options `HOST` (bind address), `CLIENT_IP_HEADER`, `CLIENT_REGION_HEADER`. The headers are
   honoured only when `TRUST_PROXY ≥ 1` (cloudflared is that one hop); otherwise the socket address applies, so a
   direct client cannot forge them. Login records now store the region (`cf-ipcountry`). The `listening` log line
   shows host, trusted hops and the header. Tests added in `config.test.ts` and `presence.test.ts` (trusted vs
   untrusted instance on one database).
2. **cloudflared 2026.10.1** installed via winget (`C:\Program Files (x86)\cloudflared\cloudflared.exe`).
3. **Scripts** `deploy/windows/start.ps1 | stop.ps1 | status.ps1`, template `named-tunnel.example.yml`.
   `start.ps1` starts the Quick Tunnel, waits for its `https://<words>.trycloudflare.com` address, exports
   `APP_ORIGIN=<address>`, `HOST=127.0.0.1`, `TRUST_PROXY=1`, `CLIENT_IP_HEADER=cf-connecting-ip`,
   `CLIENT_REGION_HEADER=cf-ipcountry` (environment wins over the env file), starts
   `node --env-file=.env server\dist\index.js`, waits for `/readyz`, prints the address. Options `-Named <tunnel>
   -Origin https://host`, `-NoTunnel -Origin …` (tunnel runs as a Windows service), `-Dev` (in-memory stack),
   `-Build`. Pids, logs and the live origin live in `deploy/windows/run/` (git-ignored).
4. **Protected configuration** `C:\Users\rania\Desktop\game-hosted\.env` (git-ignored; NTFS ACL: user R/W + SYSTEM
   only; verified with `icacls`). Contains `NODE_ENV=production`, Supabase URL + publishable key (read through the
   Supabase MCP – not secret), a locally generated `SESSION_SECRET`, `HOST=127.0.0.1`, `TRUST_PROXY=1`, both
   headers, `INTERNAL_IDENTITY_DOMAIN=id.52private.trycloudflare.com` (pinned so the changing tunnel address never
   changes account creation), `ENGINE_WORKERS=2`, and **two placeholders only the owner can fill**:
   `SUPABASE_SERVICE_ROLE_KEY` and `DATABASE_URL`. `start.ps1` refuses to run while a `PLACEHOLDER` remains.
5. **Build** `npm run build:hosted` → `dist/` + `server/dist/`.
6. **Docs**: `WINDOWS-TUNNEL.md` (new), HANDOFF round-4 section + blockers, DEPLOY §2a pointer, ARCHITECTURE,
   `.env.example`.

## 3. Verified today (real Quick Tunnel, in-memory development stack via `start.ps1 -Dev`, no secrets needed)

| check | result |
|---|---|
| `start.ps1 -Dev` | tunnel address obtained in a few seconds; server ready; `listening` shows `host: 127.0.0.1, trustProxy: 1, clientIpHeader: cf-connecting-ip` |
| `Get-NetTCPConnection -LocalPort 3000` | listens on `127.0.0.1` only |
| `GET /readyz`, `GET /` via `https://….trycloudflare.com` | 200, 200 |
| customer + owner login through Cloudflare | 200; cookie `HttpOnly; SameSite=Lax` (Secure is forced in production mode) |
| login record of the tunnelled login | ip = the PC's public address and region `US`, identical to Cloudflare's `/cdn-cgi/trace` for the same connection; not `127.0.0.1` |
| `GET /api/admin/diagnostics` anonymous | 401 |
| `stop.ps1` / `status.ps1` | both processes stopped, port released |
| type checks | clean |
| server suite | 58/58 (48 non-equivalence in 27 s; engine + equivalence 10/10 in 328 s under heavy CPU load from another session) |

## 4. Quick Tunnel semantics (as documented for the owner)

A new random address on every start; the old one dies immediately; `APP_ORIGIN` follows automatically; sessions do
not carry over (cookie bound to the old origin) but accounts, subscriptions, history and login records are in
Supabase and unaffected; no uptime guarantee and possible Cloudflare rate limits – testing only. Named tunnel
(stable hostname on a domain in a Cloudflare account) is prepared: `cloudflared tunnel login / create 52private /
route dns`, config template, `start.ps1 -Named 52private -Origin https://play.example.com`, or run cloudflared as
a Windows service and `start.ps1 -NoTunnel -Origin …`.

## 5. NOT done (blocked on the two secrets)

* Production start (`start.ps1` without `-Dev`) – refuses while placeholders remain.
* Live Supabase verifier, owner bootstrap, phone/cellular checklist, deployed latency.
* The pinned identity domain has not been tested against Supabase's e-mail validation (the verifier will show it;
  fallback: a subdomain of a domain the owner controls).

## 6. Exact remaining steps for the owner

1. Edit `C:\Users\rania\Desktop\game-hosted\.env`: replace the two `PLACEHOLDER` values (service-role / secret key
   from Project Settings → API Keys; session-pooler URI with the database password from Connect). Never paste
   them anywhere else.
2. Supabase → Authentication: sign-ups OFF, only e-mail provider, confirm e-mail OFF.
3. In PowerShell, in the worktree: `node --env-file=.env --import tsx scripts/hosted/verifySupabase.ts` → `FAIL 0`.
4. `.\deploy\windows\start.ps1` → note the address. `npm run bootstrap:owner -- --username <you>` in your own
   terminal (password shown once). Sign in on the phone, enrol MFA, set the Instagram handle.
5. Phone checklist in `WINDOWS-TUNNEL.md` §7 (cellular only), then paste the results into `HANDOFF.md`.
