-- Preserve each customer's unspent wall-clock grant at conversion, then stop wall-clock expiry.
-- Existing columns remain as historical metadata for purchase records; balance is authoritative.
alter table app.accounts add column remaining_ms double precision not null default 0 check (remaining_ms >= 0 and remaining_ms <= 315360000000);
alter table app.accounts add column usage_updated_at timestamptz not null default now();
alter table app.accounts add column usage_lease_until timestamptz;
alter table app.accounts add column usage_version integer not null default 0;
update app.accounts set remaining_ms = least(315360000000, greatest(0,
  case when activated_at is null then coalesce(pending_hours, 0) * 3600000
       else extract(epoch from (expires_at - now())) * 1000 end));

-- Server-renewed connections keep background tabs billable without browser timer callbacks.
create table app.usage_connections (
  id uuid primary key,
  account_id uuid not null references app.accounts(id) on delete cascade,
  session_id uuid not null references app.sessions(id) on delete cascade,
  tab_id text not null,
  lease_until timestamptz not null
);
create index usage_connections_account_idx on app.usage_connections(account_id, lease_until);
create index usage_connections_session_idx on app.usage_connections(session_id);
create table app.hour_adjustments (
  idempotency_key text primary key,
  account_id uuid not null references app.accounts(id) on delete cascade,
  requested_ms double precision not null,
  previous_ms double precision not null,
  new_ms double precision not null,
  actor_id uuid,
  at timestamptz not null default now()
);
alter table app.usage_connections enable row level security;
alter table app.hour_adjustments enable row level security;
do $$ begin
  if exists(select 1 from pg_roles where rolname='anon') then
    revoke all on app.usage_connections, app.hour_adjustments from anon;
  end if;
  if exists(select 1 from pg_roles where rolname='authenticated') then
    revoke all on app.usage_connections, app.hour_adjustments from authenticated;
  end if;
end $$;

insert into app.site_config(key,value) values('access_billing_mode','"online"') on conflict(key) do update set value=excluded.value;
