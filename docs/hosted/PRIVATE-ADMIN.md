# Private owner dashboard

The dashboard is accessible through a bookmark such as `https://<site>/owner/<random-hex>`.
There is no dashboard link in either the owner or customer game menu. The old `/admin` route, guesses and
suffixes return 404. The link itself is not a login credential: privileged API operations still require an
enabled owner account, a valid session and verified MFA in production. Mutations also require CSRF checks.

## Obtain and use the bookmark

After building, use the same protected environment file as the running application:

```sh
node --env-file=.env server/dist/bootstrapOwner.js --show-admin-url
```

This prints the full URL without creating an account or connecting to Supabase. On a host that already supplies
environment variables, omit `--env-file=.env`. The source equivalent is
`node --env-file=.env --import tsx server/src/cli/bootstrapOwner.ts --show-admin-url`. On the Windows PC the
wrapper `deploy\windows\owner.ps1 -ShowAdminUrl` runs the same compiled file as `NODE_ENV=production` and fills
`APP_ORIGIN` from the running tunnel, so the printed host is the current one; `owner.ps1 -Username <name>
-IdentityEmail <address you control>` creates the owner (see `WINDOWS-TUNNEL.md` §5).

Open the link and sign in with the owner account. A new owner sees the MFA enrolment panel before privileged data
is loaded. Once enrolled, owner login also requires the authenticator code. Bookmark the URL; use it again after
returning to the game. Customers who know the path still cannot see the dashboard or use its APIs.

The normal owner-creation command prints this URL alongside the one-time password. There is no public signup.
Creating the first real owner and testing customer creation against Supabase still belong to deployment setup.

## Configuration and rotation

By default, the server derives the path from a domain-separated HMAC of `SESSION_SECRET`. It is stable across
restarts and deployments that keep that secret. Rotating the session secret changes this default bookmark and
signs existing sessions out. No actual path or secret is compiled into the public browser bundle.

Optionally set `ADMIN_PATH` in the server environment to `/owner/` followed by 32–64 random lowercase hexadecimal
characters. Generate a value locally with:

```sh
node -e "console.log('/owner/'+require('node:crypto').randomBytes(24).toString('hex'))"
```

Store the generated value in the protected `.env`, never `VITE_*` or a committed file. An explicit `ADMIN_PATH`
stays unchanged when the session secret rotates. Change it and restart the server to rotate just the bookmark.
The CLI uses `APP_ORIGIN` for the hostname, so a new Cloudflare Quick Tunnel hostname changes the full URL even
when the path remains stable. A named tunnel with a stable hostname avoids that hostname change.

The public login page and customer session responses do not reveal the bookmark. The owner session receives it
before MFA enrolment so the UI can recognize the setup route. Private-entry HTML uses `no-store`, `no-referrer`
and `X-Robots-Tag: noindex, nofollow, noarchive`; it contains no account data. These are supplementary protections,
not substitutes for authorization. A browser bookmark/history or a host's request logs can still contain the URL.

## Verification

```sh
node node_modules/vitest/vitest.mjs run --config server/vitest.admin-entry.config.ts
npm run typecheck
npm run typecheck:hosted
```

The focused suite needs no database and checks exact path matching, old-route rejection, owner-only disclosure,
and anonymous/customer/MFA/suspended-owner API denial. Its HTTP fixture uses a repository double.

Before deploying, also run the existing PostgreSQL-backed auth/static tests and Playwright flows on the PC:

```sh
npm run test:hosted -- server/test/auth.test.ts server/test/static.test.ts
npm run build:hosted
npm run audit:bundle
npm run test:e2e
```

The updated browser flows cover direct bookmarked login, reload, menu-link absence, customer denial, account
creation and expiry. They are local development tests; live Supabase and public HTTPS checks are still required.
