-- Additive foundation for the Firebase -> Supabase migration.
-- No application traffic is switched by this migration. Backend-only access is intentional.
create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key references auth.users(id) on delete restrict,
  legacy_firebase_uid text unique,
  steam_id64 text unique,
  public_id text unique,
  display_name text,
  avatar_url text,
  role text not null default 'user',
  disabled_at timestamptz,
  profile jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_users_steam_id64_format check (steam_id64 is null or steam_id64 ~ '^[0-9]{17}$')
);

create table if not exists public.user_access (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  last_ip inet,
  last_ip_at timestamptz,
  ip_history jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.bans (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  status text not null default 'active',
  reason text,
  expires_at timestamptz,
  issued_by uuid references public.app_users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bans_active_expiry_idx on public.bans (expires_at) where status = 'active';

create table if not exists public.orders (
  id text primary key,
  user_id uuid not null references public.app_users(id) on delete restrict,
  status text not null,
  product_type text,
  amount numeric(14,2),
  currency text,
  provider text,
  provider_transaction_id text unique,
  provider_status text,
  redirect_url text,
  payment_method text,
  expires_at timestamptz,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_user_created_idx on public.orders (user_id, created_at desc);
create index if not exists orders_status_updated_idx on public.orders (status, updated_at);

create table if not exists public.checkout_locks (
  user_id uuid primary key references public.app_users(id) on delete cascade,
  order_id text not null references public.orders(id) on delete cascade,
  status text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create index if not exists checkout_locks_expiry_idx on public.checkout_locks (expires_at);

create table if not exists public.payment_idempotency (
  idempotency_key text primary key,
  user_id uuid not null references public.app_users(id) on delete cascade,
  order_id text references public.orders(id) on delete set null,
  request_hash text,
  status text not null,
  redirect_url text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_idempotency_user_idx on public.payment_idempotency (user_id, created_at desc);

create table if not exists public.entitlements (
  id text primary key,
  user_id uuid references public.app_users(id) on delete set null,
  steam_id64 text not null,
  entitlement_type text not null default 'vip',
  status text not null,
  display_name text,
  expires_at timestamptz,
  granted_at timestamptz,
  revoked_at timestamptz,
  revoke_to_status text,
  processing_token uuid,
  processing_until timestamptz,
  source_order_id text references public.orders(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entitlements_steam_id64_format check (steam_id64 ~ '^[0-9]{17}$')
);
create index if not exists entitlements_steam_status_idx on public.entitlements (steam_id64, status);
create index if not exists entitlements_processing_idx on public.entitlements (status, processing_until);

create table if not exists public.activity_points_history (
  id bigint generated always as identity primary key,
  event_key text not null,
  steam_id64 text not null,
  user_id uuid references public.app_users(id) on delete set null,
  entry_type text not null,
  amount bigint not null,
  reason text,
  created_at timestamptz not null default now(),
  unique (event_key, steam_id64)
);
create index if not exists activity_points_history_steam_created_idx on public.activity_points_history (steam_id64, created_at desc);

create table if not exists public.rust_stats_wipes (
  id text primary key,
  kind text not null default 'map',
  started_at timestamptz not null,
  ended_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists rust_stats_wipes_started_idx on public.rust_stats_wipes (started_at desc);

create table if not exists public.rust_stats_players (
  wipe_id text not null references public.rust_stats_wipes(id) on delete cascade,
  steam_id64 text not null,
  display_name text,
  last_seen_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  activity_points bigint not null default 0,
  unrewarded_playtime_sec integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (wipe_id, steam_id64),
  constraint rust_stats_players_steam_id64_format check (steam_id64 ~ '^[0-9]{17}$')
);
create index if not exists rust_stats_players_points_idx on public.rust_stats_players (wipe_id, activity_points desc);

-- All access is server-side via the Supabase secret/service credential.
-- Browser roles deliberately receive no table privileges; RLS is enabled as defense in depth.
alter table public.app_users enable row level security;
alter table public.user_access enable row level security;
alter table public.bans enable row level security;
alter table public.orders enable row level security;
alter table public.checkout_locks enable row level security;
alter table public.payment_idempotency enable row level security;
alter table public.entitlements enable row level security;
alter table public.activity_points_history enable row level security;
alter table public.rust_stats_wipes enable row level security;
alter table public.rust_stats_players enable row level security;

revoke all on table public.app_users, public.user_access, public.bans, public.orders,
  public.checkout_locks, public.payment_idempotency, public.entitlements,
  public.activity_points_history, public.rust_stats_wipes, public.rust_stats_players
  from anon, authenticated;

grant all on table public.app_users, public.user_access, public.bans, public.orders,
  public.checkout_locks, public.payment_idempotency, public.entitlements,
  public.activity_points_history, public.rust_stats_wipes, public.rust_stats_players
  to service_role;
grant usage, select on sequence public.activity_points_history_id_seq to service_role;
