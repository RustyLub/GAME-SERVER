alter table public.app_users
  add constraint app_users_single_owner_check
  check (role <> 'owner' or steam_id64 = '76561199180387602');
