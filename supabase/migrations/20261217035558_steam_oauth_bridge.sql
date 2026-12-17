-- Short-lived, one-time records for the Steam OpenID 2.0 -> Supabase OAuth2 bridge.
create table if not exists public.steam_oauth_transactions (
  state_hash text primary key,
  oauth_state text not null,
  redirect_uri text not null,
  code_challenge text not null,
  code_challenge_method text not null check (code_challenge_method = 'S256'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  payload jsonb not null default '{}'::jsonb
);
create index if not exists steam_oauth_transactions_expiry_idx on public.steam_oauth_transactions(expires_at);

create table if not exists public.steam_oauth_codes (
  code_hash text primary key,
  steam_id64 text not null check (steam_id64 ~ '^[0-9]{17}$'),
  redirect_uri text not null,
  code_challenge text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  payload jsonb not null default '{}'::jsonb
);
create index if not exists steam_oauth_codes_expiry_idx on public.steam_oauth_codes(expires_at);

create table if not exists public.steam_oauth_access_tokens (
  token_hash text primary key,
  steam_id64 text not null check (steam_id64 ~ '^[0-9]{17}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  payload jsonb not null default '{}'::jsonb
);
create index if not exists steam_oauth_access_tokens_expiry_idx on public.steam_oauth_access_tokens(expires_at);

alter table public.steam_oauth_transactions enable row level security;
alter table public.steam_oauth_codes enable row level security;
alter table public.steam_oauth_access_tokens enable row level security;
revoke all on table public.steam_oauth_transactions, public.steam_oauth_codes, public.steam_oauth_access_tokens from anon, authenticated;
grant all on table public.steam_oauth_transactions, public.steam_oauth_codes, public.steam_oauth_access_tokens to service_role;
