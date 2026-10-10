# 52 Private – deployment (Supabase + Render)

One Render web service serves the built frontend (`dist/`) and the API from the same origin. Supabase provides
Auth (credentials, owner TOTP) and Postgres (all application data). The Node server runs the engines in worker threads.
Nothing engine-related is ever sent to a browser.

## 0. What you need

* A Supabase project. One was created for this work: **`52-private`**, ref `xtvsbnfswyfqjrvqfbau`, region us-east-2
  (Ohio), free plan, URL `https://xtvsbnfswyfqjrvqfbau.supabase.co`. The schema below is applied to it already
  (`app` schema, migration `0001_init.sql`). You can use it or create your own and run the migration.
* A Render account with this repository connected (private repo `Pmoneyonthaweb/21-strategy`, branch `hosted/52-private`).
* Your Instagram handle / URL for the contact links.

## 1. Supabase – one-time settings (dashboard)

1. **Authentication → Sign In / Providers → Email**: keep *Enable email provider* ON (the server signs customers in with
   a password), turn **Confirm email OFF** (the server creates confirmed users itself), and turn OFF every other
   provider (phone, magic link, OAuth, anonymous).
2. **Authentication → Settings (General)**: set **Allow new users to sign up → OFF**. Customers are created only by the
   server's admin API with the service-role key; nobody can self-register.
3. **Authentication → Email templates**: not used. No e-mail is ever sent – identities are opaque addresses
   `<random id>@<identity domain>`. Supabase Auth **rejects reserved TLDs** (`.invalid`, `.example`, `.test`,
   `.localhost` – checked against the live API on 2026-10-10: "Email address … is invalid"), so the domain must be a
   real one under your control: by default `id.<host of APP_ORIGIN>` (for example `id.52private.onrender.com`), or
   set `INTERNAL_IDENTITY_DOMAIN` to a subdomain of a domain you own. Nothing is ever delivered to these addresses and
   they are never displayed. The owner-bootstrap command performs the first `createUser`; if Supabase refuses the
   domain it prints the exact error so you can change `INTERNAL_IDENTITY_DOMAIN` before any account exists.
   (This could not be exercised end-to-end here: the service-role key is not available to this environment.)
4. **Authentication → Multi-Factor**: TOTP is enabled by default on Supabase projects; keep it on. The owner enrols
   from the dashboard's *Settings → Two-factor authentication* panel (QR secret shown once, verified with a code).
5. **Project Settings → Data API**: leave *Exposed schemas* at `public` (the default). All application tables live in
   the private schema `app`, with Row Level Security enabled and no policies, and every privilege revoked from `anon`
   and `authenticated`. The browser never talks to Supabase anyway – only the server does.
6. Collect the values for the environment:
   * `SUPABASE_URL` – Project Settings → Data API → Project URL
   * `SUPABASE_ANON_KEY` – Project Settings → API keys → *anon* (legacy) or *publishable* key
   * `SUPABASE_SERVICE_ROLE_KEY` – Project Settings → API keys → *service_role* (legacy) or *secret* key (server only!)
   * `DATABASE_URL` – Project Settings → Database → Connection string, **Session pooler** (port 5432) or direct,
     with the database password. Example: `postgresql://postgres.xtvsbnfswyfqjrvqfbau:PASSWORD@aws-0-us-east-2.pooler.supabase.com:5432/postgres`

### Migrations

The schema is version-controlled in `server/src/db/migrations/*.sql` (mirrored in `supabase/migrations/`). The server
applies pending migrations on every start (`app.schema_migrations` records them, under an advisory lock), and
`npm run migrate:hosted` applies them by hand. For the project above, `0001_init.sql` is already applied and recorded.
To apply through the Supabase SQL editor instead, run the file and then
`insert into app.schema_migrations (name) values ('0001_init.sql')`.

## 2. Render – the web service

`render.yaml` at the repository root is a Blueprint for the service. Either *New → Blueprint* and point Render at the
repo, or create a Web Service by hand with the same values:

| setting | value |
|---|---|
| Runtime | Node (`NODE_VERSION` 22.12.0 or newer 22.x LTS; Node 24 also works) |
| Build command | `npm ci && npm run build:hosted` |
| Start command | `npm run start:hosted` |
| Health check path | `/readyz` |
| Region | Ohio (us-east-2) – same as the Supabase project |

Environment variables (Render → Environment). **Secrets go here, never in the repo, never with a `VITE_` prefix.**

| variable | value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | `https://<service>.onrender.com` (or your custom domain, scheme + host only) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` | from step 1 |
| `DATABASE_SSL` | `require` (default) |
| `SESSION_SECRET` | 48+ random characters (`openssl rand -base64 48`); Render can generate it |
| `INTERNAL_IDENTITY_DOMAIN` | empty = `id.<host of APP_ORIGIN>`; or a subdomain of a domain you own (no reserved TLDs) |
| `ENGINE_TIME_BUDGET_MS` / `ENGINE_ENDGAME_BUDGET_MS` | `80` / `400` (search time per decision, see §7) |
| `TRUST_PROXY` | `1` (Render terminates TLS and sets `X-Forwarded-For` with one hop) |
| `ADMIN_MFA_REQUIRED` | `true` |
| `ENGINE_WORKERS` | empty = automatic (CPUs − 1, max 4). Set `1` on the 0.5-CPU Starter instance |
| `ENGINE_TIMEOUT_MS` | `8000` |
| `LOGIN_IP_RETENTION_DAYS` | `30` |
| `HEARTBEAT_SECONDS` / `PRESENCE_STALE_SECONDS` | `25` / `90` |
| `SITE_NAME` | `52 Private` (also editable in the dashboard) |

Cookies: the session cookie is `HttpOnly; Secure; SameSite=Lax; Path=/`, 30 days absolute, 7 days idle (sliding).
`APP_ORIGIN` must match the public origin exactly: it is the CSRF origin check. HTTPS is provided by Render;
`Strict-Transport-Security` is sent in production.

Deploy. Watch the logs for `migrations applied` and `listening`. `GET /readyz` returns the database and engine status.

## 3. Owner bootstrap (once)

There is no admin UI for creating the first owner and no default credentials. From a Render **Shell** on the service
(or locally with the same environment variables in `.env`):

```bash
npm run bootstrap:owner -- --username <your-username>
```

It creates the Supabase Auth user and the owner row, grants every available engine, and prints the generated
password **once**. Then sign in on the site, open *Menu → Dashboard*: with `ADMIN_MFA_REQUIRED=true` the dashboard is
locked until you enrol an authenticator app (*Settings → Two-factor authentication*; confirm your password, add the
secret to Google Authenticator / 1Password / Authy, enter the code). From then on every owner login asks for a code.
A second owner needs `--allow-additional`.

## 4. Creating a customer, assigning engines, renewing

Dashboard → *Customers* → **New account**:

1. username (3–32 chars, lowercase letters, digits, `. _ -`), plan preset (Regular = A, Premium = B, Experimental =
   C + B – refused while C is unavailable –, Custom = tick engines), duration (Daily = 24 h, Weekly = 168 h, Custom
   hours), activation (**on the first successful login** – the default – or **immediately**), optional device
   limit, payment reference and private note, optional password (otherwise a strong one is generated);
2. the password is shown **once** with a Copy button – send it to the customer, then *Done – hide it*.

Per account (click **Open**): tick/untick engines and *Save engines*; *Apply a plan preset* copies a preset's engines
onto that account (editing a preset never changes existing accounts); **Renew** adds Daily / Weekly / Custom hours
to the later of the current expiry and now (a retried click can never add time twice – each click carries an
idempotency key); **Set expiration** to an exact moment; **Activate now** for a first-login account; **Suspend /
Re-enable** (suspension survives renewals); **Reset password** (shown once, signs the customer out everywhere);
**Revoke** one session or all. Login records (time, address, device), connection status and the audit trail are on the
same panel. *Settings* holds the Instagram contact, the site name, the customer-facing engine names, the address
retention period and the plan presets.

## 5. Backups and restore

* Supabase (free plan) keeps no automatic backups – take your own: `pg_dump "$DATABASE_URL" --schema=app --schema=auth
  -Fc -f 52private-$(date +%F).dump` from any machine with `pg_dump` 17 (the Pro plan adds daily backups and PITR).
  The `auth` schema holds the users and the owner's MFA factor; `app` holds everything else.
* Restore into an empty project: `pg_restore --no-owner --no-privileges -d "$DATABASE_URL" 52private-….dump`, then
  redeploy (the migration runner sees `app.schema_migrations` and does nothing).
* Customers can also export their own history (History → Download all) and re-import it.

## 6. Upgrade and rollback

* **Upgrade**: merge into `hosted/52-private`, push, deploy (`autoDeploy: false` in the Blueprint – deploy by hand
  from the Render dashboard after `npm run test:hosted` and `npm run test:e2e` pass locally). Migrations are
  additive and applied on start; the server refuses to start if one fails, so a broken migration never half-applies.
* **Rollback**: Render → Deploys → *Rollback* to the previous deploy. Schema migrations are forward-only: write a new
  migration to undo a change rather than editing an applied file.
* Rotating `SESSION_SECRET` signs everyone out (harmless; history is on the server). Rotating the Supabase keys
  requires a redeploy with the new values.

## 7. Choosing resources (measure first)

Each recommendation is one bounded search with the app's own live configuration: `ENGINE_TIME_BUDGET_MS` (default
80 ms; tactical positions may use 1.75×) outside the 12-card window and `ENGINE_ENDGAME_BUDGET_MS` (default 400 ms)
inside it, where the exact solver works. Lower budgets = lower latency and slightly shallower searches; the browser
app uses 28 ms plus a background pre-search that the server does not have. Measured on the development machine
(12 logical CPUs, Node 24) with `npm run latency:hosted`; the numbers are in `docs/hosted/HANDOFF.md`. A Render **Starter** instance (0.5 CPU, 512 MB) is roughly 3–5× slower per core and
has half a core: run `ENGINE_WORKERS=1` and expect a few customers at a time; on the Standard instance (1 CPU, 2 GB)
`ENGINE_WORKERS=1`–`2`; Pro (2 CPU) `ENGINE_WORKERS=2`–`3`. The queue (`ENGINE_QUEUE_MAX`) and the per-account cap
(`ENGINE_PER_ACCOUNT_MAX`) keep one customer from blocking the others; when the queue is full the client shows
"ENGINE BUSY · TRY AGAIN" instead of waiting. Memory per worker is about 60–120 MB (models + search tables).
Re-run the latency script against a deployed instance (point `--base` at it after creating test accounts) before
promising capacity.
