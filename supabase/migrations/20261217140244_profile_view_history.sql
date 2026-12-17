create table public.profile_views (
  id bigint generated always as identity primary key,
  profile_user_id uuid not null references public.app_users(id) on delete cascade,
  viewer_user_id uuid not null references public.app_users(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  constraint profile_views_no_self check (profile_user_id <> viewer_user_id)
);
create index profile_views_profile_viewed_at_idx
  on public.profile_views (profile_user_id, viewed_at desc);
create index profile_views_viewer_viewed_at_idx
  on public.profile_views (viewer_user_id, viewed_at desc);
alter table public.profile_views enable row level security;
revoke all on table public.profile_views from public, anon, authenticated;
grant select, insert on table public.profile_views to service_role;
