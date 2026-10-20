# Private admin URL handoff — 2026-10-20

Prepared against `hosted/52-private` at `e049dd7e1406f957c1e29bd22d8469cd166608ac` in a separate change branch.
No deployment, Supabase account creation, Cloudflare configuration or engine changes were performed.

## Changes

- Replace `/admin` with a stable server-generated `/owner/<random>` bookmark; optional server-only `ADMIN_PATH`.
- Remove the Dashboard menu button even for the owner. Recognize the exact owner URL only after the owner session
  supplies it. Preserve direct-link login, first-time MFA enrolment, refresh and browser history behavior.
- Return the URL only to authenticated owner accounts; public site info and customer responses omit it.
- Return 404 for old/guessed/suffixed routes. Preserve all admin API owner, account-status, MFA and CSRF guards.
- Print/recover the bookmark using the existing compiled `bootstrapOwner.js` CLI, including after dev dependencies
  are pruned. `--show-admin-url` needs no database connection and never creates another owner.
- Update operational docs and local integration/browser test expectations.

## Verification performed here

- Frontend and server type checks passed.
- Frontend production build and server bundling passed. This environment blocks the `tsx` CLI's Unix IPC socket;
  `node --import tsx scripts/hosted/buildServer.ts` successfully ran the same bundler without that CLI socket.
- Browser bundle audit passed; engine code/models remain server-side.
- Focused config/router/HTTP tests: **10 passed**. HTTP fixture uses an in-memory repository double; the actual
  Express routes, cookie-token validation, owner role and MFA guards are exercised.
- Compiled `bootstrapOwner.js --show-admin-url` returned a valid URL with no database or account creation.

## Still to do on the PC

1. Integrate this change into Claude's active hosting work and rerun the PostgreSQL-backed auth/static tests and
   the updated Playwright flows. They could not run here because embedded PostgreSQL refuses root and this
   environment cannot switch to a non-root user. This is not a report of successful browser or live-auth testing.
2. Configure real production environment values privately, verify Supabase Auth/signup settings, start the Windows
   production server behind Cloudflare Tunnel, and set `APP_ORIGIN` to its actual HTTPS origin.
3. Create the first real owner with the compiled bootstrap command, open the printed private bookmark, enrol MFA,
   and configure the Instagram contact. The last supplied report said the schema existed with zero accounts;
   this change did not inspect the live Supabase dashboard.
4. Create a controlled customer, verify engine restrictions, expiry, renewal and presence from an external device.
   Keep engines private on the server; never put Supabase service-role credentials or the owner path in `VITE_*`.

See `PRIVATE-ADMIN.md` for the exact commands and rotation behavior. With PC hosting, the PC must stay on, awake
and connected; Cloudflare does not execute the Node engine or replace Supabase.
