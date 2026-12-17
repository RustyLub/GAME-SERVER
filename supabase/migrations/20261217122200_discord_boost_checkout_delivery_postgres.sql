CREATE OR REPLACE FUNCTION public.apply_discord_boost_payment_event(p_order_id text, p_provider_transaction_id text, p_provider_status text, p_event_key text, p_refund_id text, p_refunded_amount numeric, p_fully_refunded boolean, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_order public.orders%rowtype; v_payload jsonb; v_inserted integer; v_status text; v_delivery_inserted integer:=0;
begin
 if p_order_id is null or p_provider_transaction_id is null
  or p_provider_status not in ('CONFIRMED','CANCELED','CHARGEBACKED','PARTIALLY_REFUNDED','DISPUTED')
  or p_event_key is null or p_refunded_amount is null or p_refunded_amount<0 or p_fully_refunded is null or p_now is null
 then raise exception 'invalid_discord_boost_payment_event'; end if;
 select * into v_order from public.orders where id=p_order_id for update;
 if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
 if v_order.provider<>'platega' or v_order.provider_transaction_id<>p_provider_transaction_id
  or v_order.product_type<>'discord_boosts_month1' then return jsonb_build_object('ok',false,'error','payment_order_mismatch'); end if;
 insert into public.payment_events(event_key,order_id,provider,event_type,payload,received_at)
 values(p_event_key,p_order_id,'platega',p_provider_status,
  jsonb_build_object('providerTransactionId',p_provider_transaction_id,'refundId',p_refund_id,'refundedAmount',p_refunded_amount),p_now)
 on conflict(event_key) do nothing;
 get diagnostics v_inserted=row_count;
 v_payload:=coalesce(v_order.payload,'{}'::jsonb);
 if v_inserted=0 then return jsonb_build_object('ok',true,'duplicate',true,'status',v_order.status,'shouldSubmit',false); end if;
 v_status:=case p_provider_status when 'CONFIRMED' then 'paid' when 'CANCELED' then 'canceled'
  when 'DISPUTED' then 'disputed' when 'CHARGEBACKED' then 'chargebacked'
  else case when p_fully_refunded then 'refunded' else 'partially_refunded' end end;
 v_payload:=v_payload||jsonb_build_object('lastProviderStatus',p_provider_status,'refundedAmount',p_refunded_amount,'lastRefundId',p_refund_id);
 if p_provider_status='CONFIRMED' then
  v_payload:=v_payload||jsonb_build_object('paidAt',p_now);
  insert into public.discord_boost_deliveries(id,status,payload,created_at,updated_at)
  values(p_order_id,'SUBMITTING',jsonb_build_object('userId',v_order.user_id,'orderId',p_order_id,'boostAmount',v_payload->'boostAmount'),p_now,p_now)
  on conflict(id) do nothing;
  get diagnostics v_delivery_inserted=row_count;
  v_payload:=v_payload||jsonb_build_object('boostStatus',coalesce((select status from public.discord_boost_deliveries where id=p_order_id),'SUBMITTING'));
 elsif p_provider_status in ('DISPUTED','CHARGEBACKED') or (p_provider_status='PARTIALLY_REFUNDED' and p_fully_refunded) then
  v_payload:=v_payload||jsonb_build_object('boostReviewRequired',true);
 end if;
 update public.orders set status=v_status,payload=v_payload,updated_at=p_now where id=p_order_id;
 update public.checkout_locks set status=v_status,expires_at=p_now,updated_at=p_now where user_id=v_order.user_id and order_id=p_order_id;
 return jsonb_build_object('ok',true,'duplicate',false,'status',v_status,'boostStatus',v_payload->>'boostStatus','shouldSubmit',v_delivery_inserted=1);
end; $function$
;

CREATE OR REPLACE FUNCTION public.fail_discord_boost_order(p_user_id uuid, p_order_id text, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_order public.orders%rowtype; v_lock public.checkout_locks%rowtype;
begin
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id and product_type='discord_boosts_month1' for update;
 if not found then return false; end if;
 if v_order.status='creating' then update public.orders set status='creation_failed',updated_at=p_now where id=p_order_id; end if;
 update public.payment_idempotency set status='failed',updated_at=p_now where order_id=p_order_id and user_id=p_user_id and status='creating';
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if found and v_lock.order_id=p_order_id then update public.checkout_locks set status='failed',expires_at=p_now,updated_at=p_now where user_id=p_user_id; end if;
 return true;
end; $function$
;

CREATE OR REPLACE FUNCTION public.finalize_discord_boost_order(p_user_id uuid, p_order_id text, p_provider_transaction_id text, p_provider_status text, p_redirect_url text, p_payment_method text, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_order public.orders%rowtype; v_lock public.checkout_locks%rowtype; v_request public.payment_idempotency%rowtype;
begin
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id and product_type='discord_boosts_month1' for update;
 if not found or v_order.status<>'creating' or v_order.expires_at<=p_now then return false; end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 select * into v_request from public.payment_idempotency where order_id=p_order_id and user_id=p_user_id for update;
 if not found or v_request.status<>'creating' or v_lock.order_id<>p_order_id or v_lock.status<>'creating' or v_lock.expires_at<=p_now then return false; end if;
 update public.orders set status='pending',provider='platega',provider_transaction_id=p_provider_transaction_id,
  provider_status=coalesce(p_provider_status,'PENDING'),redirect_url=p_redirect_url,payment_method=p_payment_method,updated_at=p_now where id=p_order_id;
 update public.checkout_locks set status='pending',updated_at=p_now where user_id=p_user_id;
 update public.payment_idempotency set status='created',redirect_url=p_redirect_url,updated_at=p_now where order_id=p_order_id;
 return true;
end; $function$
;

CREATE OR REPLACE FUNCTION public.reserve_discord_boost_order(p_user_id uuid, p_steam_id64 text, p_display_name text, p_order_id text, p_idempotency_key text, p_request_hash text, p_amount numeric, p_boost_amount integer, p_guild_invite text, p_expires_at timestamp with time zone, p_terms_version text, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_existing public.payment_idempotency%rowtype; v_lock public.checkout_locks%rowtype;
begin
 if p_user_id is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or p_order_id !~ '^[0-9a-f-]{36}$'
  or p_idempotency_key !~ '^[0-9a-f]{64}$' or p_request_hash !~ '^[0-9a-f]{64}$'
  or p_boost_amount not in (2,4,6,8,10,12) or p_amount<>p_boost_amount*36
  or p_guild_invite !~ '^https://discord[.]gg/[A-Za-z0-9-]{2,64}$'
  or p_expires_at<=p_now or p_terms_version is null or length(p_terms_version)>80 or p_now is null
 then raise exception 'invalid_discord_boost_order_arguments'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 if not exists(select 1 from public.app_users where id=p_user_id and steam_id64=p_steam_id64 and disabled_at is null) then
  raise exception 'supabase_user_not_found';
 end if;
 select * into v_existing from public.payment_idempotency where idempotency_key=p_idempotency_key for update;
 if found then
  if v_existing.user_id<>p_user_id or v_existing.request_hash<>p_request_hash then return jsonb_build_object('error','idempotency_conflict'); end if;
  return jsonb_build_object('existing',true,'orderId',v_existing.order_id,'status',v_existing.status,'redirectUrl',v_existing.redirect_url,'amount',coalesce((v_existing.payload->>'amount')::numeric,0));
 end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if found and v_lock.expires_at>p_now and v_lock.status in ('creating','pending') then
  return jsonb_build_object('error','payment_already_pending');
 end if;
 insert into public.orders(id,user_id,status,product_type,amount,currency,expires_at,payload,created_at,updated_at)
 values(p_order_id,p_user_id,'creating','discord_boosts_month1',p_amount,'RUB',p_expires_at,
  jsonb_build_object('steamId64',p_steam_id64,'displayName',left(coalesce(p_display_name,'Rusty.Lub Player'),64),
   'product','discord_boosts_month1','boostAmount',p_boost_amount,'boostMonths',1,'guildInvite',p_guild_invite,
   'termsAcceptance',jsonb_build_object('version',p_terms_version,'acceptedAt',p_now,'method','vip_checkout_checkbox')),p_now,p_now);
 insert into public.payment_idempotency(idempotency_key,user_id,order_id,request_hash,status,payload,created_at,updated_at)
 values(p_idempotency_key,p_user_id,p_order_id,p_request_hash,'creating',jsonb_build_object('amount',p_amount),p_now,p_now);
 insert into public.checkout_locks(user_id,order_id,status,expires_at,updated_at)
 values(p_user_id,p_order_id,'creating',p_expires_at,p_now)
 on conflict(user_id) do update set order_id=excluded.order_id,status=excluded.status,expires_at=excluded.expires_at,updated_at=excluded.updated_at;
 return jsonb_build_object('existing',false,'orderId',p_order_id,'status','creating','amount',p_amount);
end; $function$
;

CREATE OR REPLACE FUNCTION public.update_discord_boost_delivery(p_order_id text, p_holdboost_order_id text, p_status text, p_progress integer, p_failure_code text, p_now timestamp with time zone DEFAULT clock_timestamp())
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare v_order public.orders%rowtype; v_payload jsonb; v_delivery_payload jsonb;
begin
 if p_order_id is null or p_status not in ('SUBMITTING','PENDING','PROCESSING','COMPLETED','FAILED')
  or (p_progress is not null and p_progress<0) or p_now is null then raise exception 'invalid_discord_boost_delivery_update'; end if;
 select * into v_order from public.orders where id=p_order_id and product_type='discord_boosts_month1' for update;
 if not found then return false; end if;
 select payload into v_delivery_payload from public.discord_boost_deliveries where id=p_order_id for update;
 if not found then return false; end if;
 v_delivery_payload:=coalesce(v_delivery_payload,'{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object(
  'holdBoostOrderId',p_holdboost_order_id,'progress',p_progress,'failureCode',p_failure_code,
  'checkedAt',p_now,'providerCreatedAt',case when p_holdboost_order_id is not null then p_now else null end));
 update public.discord_boost_deliveries set status=p_status,payload=v_delivery_payload,updated_at=p_now where id=p_order_id;
 v_payload:=coalesce(v_order.payload,'{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object(
  'holdBoostOrderId',p_holdboost_order_id,'boostStatus',p_status,'boostProgress',p_progress,'boostFailure',p_failure_code));
 update public.orders set payload=v_payload,updated_at=p_now where id=p_order_id;
 return true;
end; $function$
;

revoke all on function public.apply_discord_boost_payment_event(p_order_id text, p_provider_transaction_id text, p_provider_status text, p_event_key text, p_refund_id text, p_refunded_amount numeric, p_fully_refunded boolean, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.apply_discord_boost_payment_event(p_order_id text, p_provider_transaction_id text, p_provider_status text, p_event_key text, p_refund_id text, p_refunded_amount numeric, p_fully_refunded boolean, p_now timestamp with time zone) to service_role;
revoke all on function public.fail_discord_boost_order(p_user_id uuid, p_order_id text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.fail_discord_boost_order(p_user_id uuid, p_order_id text, p_now timestamp with time zone) to service_role;
revoke all on function public.finalize_discord_boost_order(p_user_id uuid, p_order_id text, p_provider_transaction_id text, p_provider_status text, p_redirect_url text, p_payment_method text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.finalize_discord_boost_order(p_user_id uuid, p_order_id text, p_provider_transaction_id text, p_provider_status text, p_redirect_url text, p_payment_method text, p_now timestamp with time zone) to service_role;
revoke all on function public.reserve_discord_boost_order(p_user_id uuid, p_steam_id64 text, p_display_name text, p_order_id text, p_idempotency_key text, p_request_hash text, p_amount numeric, p_boost_amount integer, p_guild_invite text, p_expires_at timestamp with time zone, p_terms_version text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.reserve_discord_boost_order(p_user_id uuid, p_steam_id64 text, p_display_name text, p_order_id text, p_idempotency_key text, p_request_hash text, p_amount numeric, p_boost_amount integer, p_guild_invite text, p_expires_at timestamp with time zone, p_terms_version text, p_now timestamp with time zone) to service_role;
revoke all on function public.update_discord_boost_delivery(p_order_id text, p_holdboost_order_id text, p_status text, p_progress integer, p_failure_code text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.update_discord_boost_delivery(p_order_id text, p_holdboost_order_id text, p_status text, p_progress integer, p_failure_code text, p_now timestamp with time zone) to service_role;
