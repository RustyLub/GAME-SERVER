create or replace function public.record_registration_ip(
  p_bucket_key text,
  p_user_id uuid,
  p_window_ms bigint,
  p_now timestamptz default clock_timestamp()
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_payload jsonb;
  v_accounts jsonb;
  v_next_accounts jsonb := '{}'::jsonb;
  v_entry record;
  v_registered_at_ms bigint;
  v_now_ms bigint;
  v_cutoff_ms bigint;
  v_count integer;
begin
  if p_bucket_key is null or p_bucket_key !~ '^[0-9a-f]{64}$'
     or p_user_id is null
     or p_window_ms is null or p_window_ms < 60000 or p_window_ms > 15552000000
     or p_now is null then
    raise exception 'invalid_registration_ip_arguments';
  end if;
  v_now_ms := floor(extract(epoch from p_now) * 1000)::bigint;
  v_cutoff_ms := v_now_ms - p_window_ms;
  insert into public.registration_ip_buckets (bucket_key, account_count, expires_at, payload, updated_at)
  values (p_bucket_key, 0, p_now + (p_window_ms * interval '1 millisecond'), jsonb_build_object('accounts', '{}'::jsonb), p_now)
  on conflict (bucket_key) do nothing;
  select payload into v_payload from public.registration_ip_buckets where bucket_key = p_bucket_key for update;
  v_accounts := case when jsonb_typeof(v_payload -> 'accounts') = 'object' then v_payload -> 'accounts' else '{}'::jsonb end;
  for v_entry in select key, value from jsonb_each(v_accounts)
  loop
    if coalesce(v_entry.value ->> 'registeredAtMs', '') ~ '^[0-9]+$' then
      v_registered_at_ms := (v_entry.value ->> 'registeredAtMs')::bigint;
      if v_registered_at_ms >= v_cutoff_ms and v_registered_at_ms <= v_now_ms then
        v_next_accounts := v_next_accounts || jsonb_build_object(v_entry.key, jsonb_build_object('registeredAtMs', v_registered_at_ms));
      end if;
    end if;
  end loop;
  if not (v_next_accounts ? p_user_id::text) then
    v_next_accounts := v_next_accounts || jsonb_build_object(p_user_id::text, jsonb_build_object('registeredAtMs', v_now_ms));
  end if;
  select count(*)::integer into v_count from jsonb_object_keys(v_next_accounts);
  update public.registration_ip_buckets
  set account_count = v_count, expires_at = p_now + (p_window_ms * interval '1 millisecond'),
      updated_at = p_now, payload = jsonb_build_object('accounts', v_next_accounts)
  where bucket_key = p_bucket_key;
  return v_count;
end;
$$;

revoke all on function public.record_registration_ip(text, uuid, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.record_registration_ip(text, uuid, bigint, timestamptz) to service_role;
