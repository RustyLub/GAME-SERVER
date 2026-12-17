revoke all on sequence public.profile_views_id_seq from public, anon, authenticated;
grant usage, select on sequence public.profile_views_id_seq to service_role;
