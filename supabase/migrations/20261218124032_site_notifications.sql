create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.app_users(id) on delete cascade,
  category text not null check (category in ('support','order','vip','news','update','clan','system')),
  title_ru text not null,
  body_ru text not null default '',
  title_en text not null,
  body_en text not null default '',
  href text not null,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_broadcast_created_idx on public.notifications (created_at desc) where user_id is null;
create table if not exists public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);
create index if not exists notification_reads_user_idx on public.notification_reads (user_id, read_at desc);
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
revoke all on public.notifications from anon, authenticated;
revoke all on public.notification_reads from anon, authenticated;
grant select, insert, update, delete on public.notifications to service_role;
grant select, insert, update, delete on public.notification_reads to service_role;
