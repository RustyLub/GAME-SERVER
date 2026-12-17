alter table public.promo_codes add column if not exists updated_at timestamptz not null default now();
