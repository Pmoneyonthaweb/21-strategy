-- Additive lobby schema. Private server access only, matching 0001's app schema policy.
create table app.lobby_profiles (
  account_id uuid primary key references app.accounts(id) on delete cascade,
  public_alias text not null unique default ('Player-' || left(replace(gen_random_uuid()::text, '-', ''), 12))
    check (public_alias ~ '^[A-Za-z0-9][A-Za-z0-9 _-]{2,23}$'),
  revision integer not null default 0 check (revision >= 0)
);
insert into app.lobby_profiles(account_id) select id from app.accounts;
create unique index lobby_public_alias_unique on app.lobby_profiles(lower(public_alias));

create table app.lobby_entries (
  account_id uuid not null references app.accounts(id) on delete cascade,
  game text not null check (game in ('triumph', 'blitz')),
  denomination integer not null check (denomination in (120,180,240,480,960,1200,1800,2400,3600,4800,6000,12000)),
  session_id uuid not null references app.sessions(id) on delete cascade,
  tab_id text not null check (tab_id ~ '^[A-Za-z0-9_-]{4,64}$'),
  lease_token uuid not null default gen_random_uuid(),
  refreshed_at timestamptz not null default now(),
  primary key(account_id, game)
);
create index lobby_entries_fresh_idx on app.lobby_entries(refreshed_at);
create index lobby_entries_session_idx on app.lobby_entries(session_id, tab_id);
alter table app.lobby_profiles enable row level security;
alter table app.lobby_entries enable row level security;
do $$ begin
  if exists(select 1 from pg_roles where rolname = 'anon') then
    revoke all on app.lobby_profiles, app.lobby_entries from anon;
  end if;
  if exists(select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on app.lobby_profiles, app.lobby_entries from authenticated;
  end if;
end $$;
