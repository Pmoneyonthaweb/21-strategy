-- 52 Private - initial schema.
--
-- Everything lives in the private schema `app`. It is NOT exposed through Supabase's public Data API
-- (PostgREST only serves the schemas listed in the project's API settings - `public` by default), and the
-- block at the end revokes every privilege from the `anon` and `authenticated` roles and enables Row Level
-- Security with NO policies on every table, so even an exposed schema would answer nothing to those roles.
-- The Node server connects with the database owner / service credential, which BYPASSES RLS: ownership and
-- authorization are therefore enforced in every server query (see server/src/db/repo.ts); RLS is a second
-- fence, not the mechanism.

create extension if not exists pgcrypto;

create schema if not exists app;

-- ---------------------------------------------------------------------------------------------------
-- plan presets: a label and the engines it grants. Applying a preset COPIES its engines onto an account;
-- editing a preset never changes existing accounts (the admin applies it explicitly).
-- ---------------------------------------------------------------------------------------------------
create table app.plan_presets (
  id          text primary key check (id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  label       text not null,
  engine_ids  text[] not null default '{}',
  sort_order  int not null default 100,
  updated_at  timestamptz not null default now()
);

insert into app.plan_presets (id, label, engine_ids, sort_order) values
  ('regular',      'Regular',      '{engine_a}',          10),
  ('premium',      'Premium',      '{engine_b}',          20),
  ('experimental', 'Experimental', '{engine_c,engine_b}', 30),
  ('custom',       'Custom',       '{}',                  40);

-- ---------------------------------------------------------------------------------------------------
-- accounts: one row per Supabase Auth user. `id` IS the auth user id; the auth identity is the opaque
-- e-mail `<id>@<INTERNAL_IDENTITY_DOMAIN>` (never shown, never mailed). The username -> id lookup is this
-- table and is only ever performed by the server.
-- ---------------------------------------------------------------------------------------------------
create table app.accounts (
  id               uuid primary key,
  username         text not null unique
                   check (username = lower(username) and username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  -- the opaque Supabase Auth identity (`<random>@<INTERNAL_IDENTITY_DOMAIN>`); private, never displayed
  identity_email   text not null unique,
  role             text not null default 'customer' check (role in ('customer', 'owner')),
  enabled          boolean not null default true,
  disabled_reason  text,
  plan_preset      text not null references app.plan_presets (id),
  duration_kind    text not null check (duration_kind in ('daily', 'weekly', 'custom')),
  activation_mode  text not null check (activation_mode in ('first_login', 'immediate')),
  -- hours still to be granted when the subscription activates on the first login (null once activated)
  pending_hours    numeric(12, 4) check (pending_hours is null or pending_hours >= 0),
  activated_at     timestamptz,
  expires_at       timestamptz,
  max_sessions     int check (max_sessions is null or max_sessions >= 1),
  payment_ref      text,
  note             text,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint activation_consistent check (
    (activated_at is null and expires_at is null) or (activated_at is not null and expires_at is not null)
  )
);
create index accounts_plan_idx on app.accounts (plan_preset);
create index accounts_expires_idx on app.accounts (expires_at);

-- the engines an account may use (copied from the preset, then edited per account)
create table app.account_engines (
  account_id  uuid not null references app.accounts (id) on delete cascade,
  engine_id   text not null check (engine_id ~ '^[a-z][a-z0-9_]{0,31}$'),
  granted_by  uuid,
  granted_at  timestamptz not null default now(),
  primary key (account_id, engine_id)
);

-- every purchase / renewal / manual adjustment of time, with an idempotency key so a retried request can
-- never add the same hours twice
create table app.renewals (
  id                  uuid primary key default gen_random_uuid(),
  account_id          uuid not null references app.accounts (id) on delete cascade,
  idempotency_key     text not null unique,
  kind                text not null check (kind in ('renewal', 'set_expiration', 'activation')),
  hours               numeric(12, 4),
  previous_expires_at timestamptz,
  new_expires_at      timestamptz,
  actor_id            uuid,
  reference           text,
  note                text,
  applied_at          timestamptz not null default now()
);
create index renewals_account_idx on app.renewals (account_id, applied_at desc);

-- ---------------------------------------------------------------------------------------------------
-- server-side sessions. The browser holds an opaque cookie `<session id>.<secret>`; only an HMAC of the
-- secret is stored. A session is valid while it is not revoked, before its absolute expiry, and while
-- it has been seen within the idle window (both checked in SQL with the database clock).
-- ---------------------------------------------------------------------------------------------------
create table app.sessions (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references app.accounts (id) on delete cascade,
  token_hash      text not null unique,
  aal             text not null default 'aal1' check (aal in ('aal1', 'aal2')),
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  absolute_expires_at timestamptz not null,
  idle_expires_at timestamptz not null,
  revoked_at      timestamptz,
  revoked_reason  text,
  ip              inet,
  user_agent      text,
  device_label    text
);
create index sessions_account_idx on app.sessions (account_id, created_at desc);

-- one row per open tab of a session; aggregated per account on read (stale after the configured window)
create table app.presence (
  session_id        uuid not null references app.sessions (id) on delete cascade,
  tab_id            text not null check (length(tab_id) between 1 and 64),
  account_id        uuid not null references app.accounts (id) on delete cascade,
  visible           boolean not null default true,
  view              text not null default 'game' check (length(view) <= 32),
  last_heartbeat_at timestamptz not null default now(),
  primary key (session_id, tab_id)
);
create index presence_account_idx on app.presence (account_id, last_heartbeat_at desc);

-- successful logins: server-observed address, time, session, coarse device label. The raw IP is nulled
-- by the retention job after LOGIN_IP_RETENTION_DAYS (site config `retention`), the event is kept.
create table app.login_events (
  id            bigserial primary key,
  account_id    uuid not null references app.accounts (id) on delete cascade,
  session_id    uuid references app.sessions (id) on delete set null,
  at            timestamptz not null default now(),
  ip            inet,
  ip_redacted_at timestamptz,
  user_agent    text,
  device_label  text,
  -- approximate region when a trusted proxy provides one (Render does not); never precise, never GPS
  region        text
);
create index login_events_account_idx on app.login_events (account_id, at desc);
create index login_events_ip_idx on app.login_events (at) where ip is not null;

-- ---------------------------------------------------------------------------------------------------
-- game history: one row per game and account, the customer-facing replay record as JSON, the revision
-- strictly increasing. A write with a revision <= the stored one is rejected (see repo.putGame).
-- ---------------------------------------------------------------------------------------------------
create table app.games (
  account_id   uuid not null references app.accounts (id) on delete cascade,
  game_id      text not null check (game_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  revision     int not null check (revision >= 1),
  engine_id    text,
  game_kind    text not null default 'triumph',
  outcome      text not null,
  source       text not null default 'real',
  final_score  int not null default 0,
  cards_played int not null default 0,
  started_at   timestamptz,
  ended_at     timestamptz,
  saved_at     timestamptz not null default now(),
  record       jsonb not null,
  primary key (account_id, game_id)
);
create index games_account_saved_idx on app.games (account_id, saved_at desc);
create index games_account_open_idx on app.games (account_id, saved_at desc) where outcome = 'IN_PROGRESS';

-- ---------------------------------------------------------------------------------------------------
-- admin audit log and site configuration
-- ---------------------------------------------------------------------------------------------------
create table app.audit_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  actor_id   uuid,
  action     text not null,
  target_id  uuid,
  details    jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on app.audit_log (at desc);
create index audit_log_target_idx on app.audit_log (target_id, at desc);

create table app.site_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
insert into app.site_config (key, value) values
  ('site',        '{"name": "52 Private"}'),
  ('instagram',   '{"handle": "", "url": ""}'),
  ('engine_names','{"engine_a": "Regular", "engine_b": "Premium", "engine_c": "Experimental", "engine_blitz": "Blitz"}'),
  ('retention',   '{"login_ip_days": 30, "presence_rows_days": 7, "audit_days": 365}'),
  ('presence',    '{"heartbeat_seconds": 25, "stale_seconds": 90}');

-- ---------------------------------------------------------------------------------------------------
-- lock the schema down for the public API roles (they exist on Supabase; skipped elsewhere)
-- ---------------------------------------------------------------------------------------------------
alter table app.plan_presets    enable row level security;
alter table app.accounts        enable row level security;
alter table app.account_engines enable row level security;
alter table app.renewals        enable row level security;
alter table app.sessions        enable row level security;
alter table app.presence        enable row level security;
alter table app.login_events    enable row level security;
alter table app.games           enable row level security;
alter table app.audit_log       enable row level security;
alter table app.site_config     enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on schema app from anon;
    revoke all on all tables in schema app from anon;
    revoke all on all sequences in schema app from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on schema app from authenticated;
    revoke all on all tables in schema app from authenticated;
    revoke all on all sequences in schema app from authenticated;
  end if;
end $$;
