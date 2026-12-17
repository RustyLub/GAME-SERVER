-- Atomic rolling-window rate limiting for backend-only callers.
create or replace function public.consume_rate_limit(
  p_limiter_name text,
  p_bucket_key text,
  p_window_ms integer,
  p_max_requests integer,
  p_now timestamptz default clock_timestamp()
)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_payload jsonb;
  v_hits bigint[];
  v_now_ms bigint;
begin
  if p_limiter_name is null or length(p_limiter_name) not between 1 and 64
     or p_bucket_key is null or length(p_bucket_key) <> 64
     or p_bucket_key !~ '^[0-9a-f]{64}$'
     or p_window_ms is null or p_window_ms < 1
     or p_max_requests is null or p_max_requests < 1
     or p_now is null then
    raise exception 'invalid_rate_limit_arguments' using errcode = '22023';
  end if;
  v_now_ms := floor(extract(epoch from p_now) * 1000)::bigint;
  insert into public.rate_limit_buckets (
    limiter_name, bucket_key, window_started_at, request_count, expires_at, payload
  ) values (
    p_limiter_name, p_bucket_key, p_now, 0,
    p_now + make_interval(secs => p_window_ms / 1000.0),
    jsonb_build_object('hits', '[]'::jsonb)
  ) on conflict (limiter_name, bucket_key) do nothing;
  select payload into v_payload
  from public.rate_limit_buckets
  where limiter_name = p_limiter_name and bucket_key = p_bucket_key
  for update;
  select coalesce(array_agg(value::bigint), array[]::bigint[])
  into v_hits
  from jsonb_array_elements_text(coalesce(v_payload -> 'hits', '[]'::jsonb)) as hit(value)
  where value ~ '^[0-9]{1,16}$'
    and value::numeric <= v_now_ms
    and value::numeric > v_now_ms - p_window_ms;
  if cardinality(v_hits) >= p_max_requests then
    update public.rate_limit_buckets
    set request_count = cardinality(v_hits),
        expires_at = p_now + make_interval(secs => p_window_ms / 1000.0)
    where limiter_name = p_limiter_name and bucket_key = p_bucket_key;
    return false;
  end if;
  v_hits := array_append(v_hits, v_now_ms);
  update public.rate_limit_buckets
  set window_started_at = p_now,
      request_count = cardinality(v_hits),
      expires_at = p_now + make_interval(secs => p_window_ms / 1000.0),
      payload = jsonb_build_object('hits', to_jsonb(v_hits))
  where limiter_name = p_limiter_name and bucket_key = p_bucket_key;
  return true;
end;
$$;

revoke all on function public.consume_rate_limit(text, text, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, text, integer, integer, timestamptz) to service_role;
