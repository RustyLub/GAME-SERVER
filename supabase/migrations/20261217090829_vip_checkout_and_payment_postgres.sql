create index if not exists entitlements_user_status_idx on public.entitlements(user_id,status,updated_at desc);
create or replace function public.reserve_vip_order(
 p_user_id uuid,p_steam_id64 text,p_display_name text,p_order_id text,p_idempotency_key text,p_request_hash text,p_promo_code text,
 p_list_amount numeric,p_amount numeric,p_expires_at timestamptz,p_terms_version text,p_now timestamptz default clock_timestamp()
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_existing public.payment_idempotency%rowtype; v_lock public.checkout_locks%rowtype; v_promo public.promo_codes%rowtype;
 v_entitlement public.entitlements%rowtype; v_payload jsonb; v_used integer; v_max integer;
begin
 if p_user_id is null or p_steam_id64 !~ '^7656119[0-9]{10}$' or p_order_id is null or p_order_id !~ '^[0-9a-f-]{36}$'
  or p_idempotency_key is null or p_idempotency_key !~ '^[0-9a-f]{64}$' or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
  or p_list_amount is null or p_list_amount<1 or p_amount is null or p_amount<1 or p_amount>p_list_amount
  or p_expires_at is null or p_expires_at<=p_now or p_terms_version is null or length(p_terms_version)>80 or p_now is null
 then raise exception 'invalid_vip_order_arguments'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 if not exists(select 1 from public.app_users where id=p_user_id and steam_id64=p_steam_id64) then raise exception 'supabase_user_not_found'; end if;
 select * into v_existing from public.payment_idempotency where idempotency_key=p_idempotency_key for update;
 if found then
  if v_existing.user_id<>p_user_id or v_existing.request_hash<>p_request_hash then return jsonb_build_object('error','idempotency_conflict'); end if;
  return jsonb_build_object('existing',true,'orderId',v_existing.order_id,'status',v_existing.status,'redirectUrl',v_existing.redirect_url,'amount',coalesce((v_existing.payload->>'amount')::numeric,0));
 end if;
 select * into v_entitlement from public.entitlements where user_id=p_user_id and entitlement_type='vip' order by expires_at desc nulls last,updated_at desc limit 1 for update;
 if found then
  if v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status in ('suspended','revoked')) then return jsonb_build_object('error','vip_suspended'); end if;
  if v_entitlement.status='grant_pending' then return jsonb_build_object('error','vip_delivery_pending'); end if;
  if coalesce((v_entitlement.payload->>'permanent')::boolean,false) and v_entitlement.status in ('active','grant_pending') then return jsonb_build_object('error','vip_permanent'); end if;
 end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if found and v_lock.expires_at>p_now and v_lock.status in ('creating','pending') then return jsonb_build_object('error','payment_already_pending'); end if;
 if p_promo_code is not null and p_promo_code<>'' then
  select * into v_promo from public.promo_codes where code_normalized=p_promo_code for update;
  if not found then return jsonb_build_object('error','promo_not_found'); end if;
  v_payload:=coalesce(v_promo.payload,'{}'::jsonb);
  if v_promo.status<>'active' or coalesce((v_payload->>'active')::boolean,true)=false then return jsonb_build_object('error','promo_inactive'); end if;
  if v_promo.expires_at is not null and v_promo.expires_at<=p_now then return jsonb_build_object('error','promo_expired'); end if;
  v_used:=greatest(0,coalesce((v_payload->>'usedCount')::integer,0)); v_max:=greatest(0,coalesce((v_payload->>'maxUses')::integer,0));
  if v_used>=v_max then return jsonb_build_object('error','promo_used_up'); end if;
  update public.promo_codes set payload=v_payload||jsonb_build_object('usedCount',v_used+1,'updatedAt',p_now),updated_at=p_now where id=v_promo.id;
 end if;
 insert into public.orders(id,user_id,status,product_type,amount,currency,expires_at,payload,created_at,updated_at)
 values(p_order_id,p_user_id,'creating','vip_queue_pass_10d',p_amount,'RUB',p_expires_at,
  jsonb_build_object('steamId64',p_steam_id64,'displayName',left(coalesce(p_display_name,'Rusty.Lub Player'),64),'product','vip_queue_pass_10d',
   'termsAcceptance',jsonb_build_object('version',p_terms_version,'acceptedAt',p_now,'method','vip_checkout_checkbox'),
   'promoCode',nullif(p_promo_code,''),'listAmount',case when nullif(p_promo_code,'') is null then null else p_list_amount end),p_now,p_now);
 insert into public.payment_idempotency(idempotency_key,user_id,order_id,request_hash,status,payload,created_at,updated_at)
 values(p_idempotency_key,p_user_id,p_order_id,p_request_hash,'creating',jsonb_build_object('amount',p_amount),p_now,p_now);
 insert into public.checkout_locks(user_id,order_id,status,expires_at,updated_at) values(p_user_id,p_order_id,'creating',p_expires_at,p_now)
 on conflict(user_id) do update set order_id=excluded.order_id,status=excluded.status,expires_at=excluded.expires_at,updated_at=excluded.updated_at;
 return jsonb_build_object('existing',false,'orderId',p_order_id,'status','creating','amount',p_amount);
end; $$;

create or replace function public.finalize_vip_order(p_user_id uuid,p_order_id text,p_provider_transaction_id text,p_provider_status text,p_redirect_url text,p_payment_method text,p_now timestamptz default clock_timestamp())
returns boolean language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_lock public.checkout_locks%rowtype; v_request public.payment_idempotency%rowtype;
begin
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id for update;
 if not found or v_order.status<>'creating' or v_order.expires_at<=p_now then return false; end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 select * into v_request from public.payment_idempotency where order_id=p_order_id and user_id=p_user_id for update;
 if not found or v_request.status<>'creating' or v_lock.order_id<>p_order_id or v_lock.status<>'creating' or v_lock.expires_at<=p_now then return false; end if;
 update public.orders set status='pending',provider='platega',provider_transaction_id=p_provider_transaction_id,provider_status=coalesce(p_provider_status,'PENDING'),redirect_url=p_redirect_url,payment_method=p_payment_method,updated_at=p_now where id=p_order_id;
 update public.checkout_locks set status='pending',updated_at=p_now where user_id=p_user_id;
 update public.payment_idempotency set status='created',redirect_url=p_redirect_url,updated_at=p_now where order_id=p_order_id;
 return true;
end; $$;

create or replace function public.fail_vip_order(p_user_id uuid,p_order_id text,p_now timestamptz default clock_timestamp())
returns boolean language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_payload jsonb; v_promo_code text; v_promo public.promo_codes%rowtype; v_lock public.checkout_locks%rowtype;
begin
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id for update;
 if not found then return false; end if; v_payload:=coalesce(v_order.payload,'{}'::jsonb);
 if v_order.status='creating' then
  v_promo_code:=v_payload->>'promoCode';
  if v_promo_code is not null then
   select * into v_promo from public.promo_codes where code_normalized=v_promo_code for update;
   if found then update public.promo_codes set payload=payload||jsonb_build_object('usedCount',greatest(0,coalesce((payload->>'usedCount')::integer,0)-1),'updatedAt',p_now),updated_at=p_now where id=v_promo.id; end if;
  end if;
  update public.orders set status='creation_failed',updated_at=p_now where id=p_order_id;
 end if;
 update public.payment_idempotency set status='failed',updated_at=p_now where order_id=p_order_id and user_id=p_user_id and status='creating';
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if found and v_lock.order_id=p_order_id then update public.checkout_locks set status='failed',expires_at=p_now,updated_at=p_now where user_id=p_user_id; end if;
 return true;
end; $$;

create or replace function public.apply_vip_payment_event(p_order_id text,p_provider_transaction_id text,p_provider_status text,p_event_key text,p_refund_id text,p_refunded_amount numeric,p_fully_refunded boolean,p_duration_ms bigint default 864000000,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_entitlement public.entitlements%rowtype; v_event_inserted integer;
 v_order_status text; v_order_payload jsonb; v_ent_payload jsonb; v_permanent boolean; v_blocked boolean; v_dispute_resolved boolean;
 v_start timestamptz; v_end timestamptz; v_current_expiry timestamptz; v_entitlement_id text; v_vip_status text;
begin
 if p_order_id is null or p_provider_transaction_id is null or p_provider_status not in ('CONFIRMED','CANCELED','CHARGEBACKED','PARTIALLY_REFUNDED','DISPUTED')
  or p_event_key is null or p_refunded_amount is null or p_refunded_amount<0 or p_fully_refunded is null or p_duration_ms is null or p_duration_ms<60000 or p_now is null
 then raise exception 'invalid_vip_payment_event'; end if;
 select * into v_order from public.orders where id=p_order_id for update;
 if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
 if v_order.provider<>'platega' or v_order.provider_transaction_id<>p_provider_transaction_id or v_order.product_type<>'vip_queue_pass_10d' then return jsonb_build_object('ok',false,'error','payment_order_mismatch'); end if;
 insert into public.payment_events(event_key,order_id,provider,event_type,payload,received_at)
 values(p_event_key,p_order_id,'platega',p_provider_status,jsonb_build_object('providerTransactionId',p_provider_transaction_id,'refundId',p_refund_id,'refundedAmount',p_refunded_amount),p_now) on conflict(event_key) do nothing;
 get diagnostics v_event_inserted=row_count; v_order_payload:=coalesce(v_order.payload,'{}'::jsonb);
 if v_event_inserted=0 or (p_provider_status='CONFIRMED' and v_order_payload->>'lastProviderStatus'='CONFIRMED') then return jsonb_build_object('ok',true,'duplicate',true,'status',v_order.status); end if;
 v_order_status:=case p_provider_status when 'CONFIRMED' then 'paid' when 'CANCELED' then 'canceled' when 'DISPUTED' then 'disputed' when 'CHARGEBACKED' then 'chargebacked' else case when p_fully_refunded then 'refunded' else 'partially_refunded' end end;
 v_order_payload:=v_order_payload||jsonb_build_object('lastProviderStatus',p_provider_status,'refundedAmount',p_refunded_amount,'lastRefundId',p_refund_id);
 if p_provider_status='CONFIRMED' then v_order_payload:=v_order_payload||jsonb_build_object('paidAt',p_now,'vipStatus','grant_pending','vipReason','Оплата VIP-заказа','vipPermanent',false); end if;
 if p_provider_status='CONFIRMED' then
  select * into v_entitlement from public.entitlements where user_id=v_order.user_id and steam_id64=(v_order_payload->>'steamId64') and entitlement_type='vip' order by expires_at desc nulls last,updated_at desc limit 1 for update;
  if found then
   v_entitlement_id:=v_entitlement.id; v_ent_payload:=coalesce(v_entitlement.payload,'{}'::jsonb); v_permanent:=coalesce((v_ent_payload->>'permanent')::boolean,false);
   v_dispute_resolved:=v_order_payload->>'lastProviderStatus'='DISPUTED' and (v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status='suspended'));
   v_blocked:=not v_dispute_resolved and (v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status in ('suspended','revoked')));
   v_current_expiry:=v_entitlement.expires_at;
  else v_entitlement_id:='steam_'||(v_order_payload->>'steamId64'); v_ent_payload:='{}'::jsonb; v_permanent:=false; v_dispute_resolved:=false; v_blocked:=false; v_current_expiry:=null; end if;
  if v_blocked or v_permanent then v_order_payload:=v_order_payload||jsonb_build_object('deliveryReviewRequired',true,'vipStatus','delivery_review_required');
  else
   if v_dispute_resolved then
    if v_current_expiry is not null and v_current_expiry>p_now then
     v_start:=coalesce(nullif(v_order_payload->>'vipPeriodStartsAt','')::timestamptz,v_current_expiry-(p_duration_ms*interval '1 millisecond'));
     if v_start>=v_current_expiry then v_start:=v_current_expiry-(p_duration_ms*interval '1 millisecond'); end if; v_end:=v_current_expiry;
    end if;
   else v_start:=case when v_current_expiry>p_now then v_current_expiry else p_now end; v_end:=v_start+(p_duration_ms*interval '1 millisecond'); end if;
   if v_end is null or v_end<=p_now then
    v_order_payload:=v_order_payload||jsonb_build_object('vipStatus','expired');
    if v_entitlement_id is not null and v_entitlement_id<>'steam_'||(v_order_payload->>'steamId64') then update public.entitlements set status='revoke_pending',revoke_to_status='expired',processing_token=null,processing_until=null,updated_at=p_now where id=v_entitlement_id; end if;
   else
    v_ent_payload:=v_ent_payload||jsonb_build_object('permanent',false,'lastOrderId',p_order_id,'orderId',coalesce(v_ent_payload->>'orderId',p_order_id),'source','payment','actionType','grant','actionReason','Оплата VIP-заказа','actionActor','payment','actionId',p_order_id,'actionDurationDays',10);
    insert into public.entitlements(id,user_id,steam_id64,entitlement_type,status,display_name,expires_at,source_order_id,payload,created_at,updated_at)
    values(v_entitlement_id,v_order.user_id,v_order_payload->>'steamId64','vip','grant_pending',v_order_payload->>'displayName',v_end,p_order_id,v_ent_payload,p_now,p_now)
    on conflict(id) do update set user_id=excluded.user_id,steam_id64=excluded.steam_id64,status='grant_pending',display_name=excluded.display_name,expires_at=excluded.expires_at,source_order_id=excluded.source_order_id,processing_token=null,processing_until=null,revoke_to_status=null,payload=excluded.payload,updated_at=p_now;
    v_order_payload:=v_order_payload||jsonb_build_object('vipStatus','grant_pending','vipPeriodStartsAt',v_start,'vipPeriodEndsAt',v_end,'vipExpiresAt',v_end);
   end if;
  end if;
 elsif p_provider_status in ('DISPUTED','CHARGEBACKED') or (p_provider_status='PARTIALLY_REFUNDED' and p_fully_refunded) then
  v_order_payload:=v_order_payload||jsonb_build_object('vipStatus','revoke_pending');
  update public.entitlements set status='revoke_pending',revoke_to_status=case when p_provider_status='DISPUTED' then 'suspended' else 'revoked' end,processing_token=null,processing_until=null,
   payload=payload||jsonb_build_object('actionType','revoke','actionReason',case when p_provider_status='DISPUTED' then 'Платёж оспорен' else 'Платёж возвращён' end,'actionId',p_order_id),updated_at=p_now
  where user_id=v_order.user_id and steam_id64=(v_order_payload->>'steamId64') and entitlement_type='vip' and status in ('active','grant_pending','suspended','revoke_pending');
 end if;
 update public.orders set status=v_order_status,payload=v_order_payload,updated_at=p_now where id=p_order_id;
 update public.checkout_locks set status=v_order_status,expires_at=p_now,updated_at=p_now where user_id=v_order.user_id and order_id=p_order_id;
 return jsonb_build_object('ok',true,'duplicate',false,'status',v_order_status,'vipStatus',v_order_payload->>'vipStatus');
end; $$;
revoke all on function public.reserve_vip_order(uuid,text,text,text,text,text,text,numeric,numeric,timestamptz,text,timestamptz) from public,anon,authenticated;
revoke all on function public.finalize_vip_order(uuid,text,text,text,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.fail_vip_order(uuid,text,timestamptz) from public,anon,authenticated;
revoke all on function public.apply_vip_payment_event(text,text,text,text,text,numeric,boolean,bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_vip_order(uuid,text,text,text,text,text,text,numeric,numeric,timestamptz,text,timestamptz) to service_role;
grant execute on function public.finalize_vip_order(uuid,text,text,text,text,text,timestamptz) to service_role;
grant execute on function public.fail_vip_order(uuid,text,timestamptz) to service_role;
grant execute on function public.apply_vip_payment_event(text,text,text,text,text,numeric,boolean,bigint,timestamptz) to service_role;
