-- Free fixed-price promo checkout. A zero-priced order is still reserved
-- through the normal idempotency, promo-use and checkout-lock transaction.

create or replace function public.reserve_free_vip_order(
 p_user_id uuid,p_steam_id64 text,p_display_name text,p_order_id text,p_idempotency_key text,p_request_hash text,p_promo_code text,
 p_list_amount numeric,p_expires_at timestamptz,p_terms_version text,p_now timestamptz default clock_timestamp()
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_promo public.promo_codes%rowtype; v_payload jsonb; v_result jsonb; v_order public.orders%rowtype;
begin
 if p_promo_code is null or p_promo_code='' then return jsonb_build_object('error','promo_not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 select * into v_promo from public.promo_codes where code_normalized=p_promo_code for update;
 if not found then return jsonb_build_object('error','promo_not_found'); end if;
 v_payload:=coalesce(v_promo.payload,'{}'::jsonb);
 if v_promo.status<>'active' or coalesce((v_payload->>'active')::boolean,true)=false then return jsonb_build_object('error','promo_inactive'); end if;
 if coalesce(v_payload->>'type','')<>'fixed_price' or coalesce((v_payload->>'value')::numeric,-1)<>0 then
  return jsonb_build_object('error','promo_not_free');
 end if;
 v_result:=public.reserve_vip_order(
  p_user_id,p_steam_id64,p_display_name,p_order_id,p_idempotency_key,p_request_hash,p_promo_code,
  p_list_amount,1,p_expires_at,p_terms_version,p_now
 );
 if v_result ? 'error' then return v_result; end if;
 select * into v_order from public.orders where id=v_result->>'orderId' and user_id=p_user_id for update;
 if not found then return jsonb_build_object('error','order_not_found'); end if;
 if coalesce((v_result->>'existing')::boolean,false) then
  return v_result||jsonb_build_object('amount',v_order.amount,'status',v_order.status);
 end if;
 update public.orders set amount=0,updated_at=p_now where id=v_order.id;
 update public.payment_idempotency set payload=jsonb_set(coalesce(payload,'{}'::jsonb),'{amount}','0'::jsonb,true),updated_at=p_now
  where order_id=v_order.id and user_id=p_user_id;
 return v_result||jsonb_build_object('amount',0);
end; $$;

create or replace function public.complete_free_vip_order(
 p_user_id uuid,p_order_id text,p_duration_ms bigint,p_now timestamptz default clock_timestamp()
) returns boolean language plpgsql security invoker set search_path=public as $$
declare
 v_order public.orders%rowtype; v_lock public.checkout_locks%rowtype; v_request public.payment_idempotency%rowtype;
 v_order_payload jsonb; v_entitlement public.entitlements%rowtype; v_entitlement_id text; v_ent_payload jsonb;
 v_start timestamptz; v_end timestamptz; v_steam_id64 text; v_display_name text; v_duration_days numeric;
begin
 if p_user_id is null or p_order_id is null or p_order_id !~ '^[0-9a-f-]{36}$' or
    p_duration_ms is null or p_duration_ms<60000 or p_duration_ms>31536000000 or p_now is null then
  raise exception 'invalid_free_vip_order_arguments';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,0));
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id for update;
 if not found or v_order.status<>'creating' or v_order.amount<>0 or v_order.product_type<>'vip_queue_pass_10d' or v_order.expires_at<=p_now then return false; end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if not found then return false; end if;
 select * into v_request from public.payment_idempotency where order_id=p_order_id and user_id=p_user_id for update;
 if not found or v_request.status<>'creating' or v_lock.order_id<>p_order_id or v_lock.status<>'creating' or v_lock.expires_at<=p_now then return false; end if;
 v_order_payload:=coalesce(v_order.payload,'{}'::jsonb);
 v_steam_id64:=v_order_payload->>'steamId64'; v_display_name:=left(coalesce(v_order_payload->>'displayName','Rusty.Lub Player'),64);
 if v_steam_id64 !~ '^7656119[0-9]{10}$' or not exists(select 1 from public.app_users where id=p_user_id and steam_id64=v_steam_id64) then return false; end if;
 select * into v_entitlement from public.entitlements
  where user_id=p_user_id and steam_id64=v_steam_id64 and entitlement_type='vip'
  order by expires_at desc nulls last,updated_at desc limit 1 for update;
 if found then
  v_entitlement_id:=v_entitlement.id; v_ent_payload:=coalesce(v_entitlement.payload,'{}'::jsonb);
  if v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status in('suspended','revoked')) or
     v_entitlement.status='grant_pending' or (coalesce((v_ent_payload->>'permanent')::boolean,false) and v_entitlement.status='active') then return false; end if;
  v_start:=case when v_entitlement.status='active' and v_entitlement.expires_at>p_now then v_entitlement.expires_at else p_now end;
 else
  v_entitlement_id:='steam_'||v_steam_id64; v_ent_payload:='{}'::jsonb; v_start:=p_now;
 end if;
 v_end:=v_start+(p_duration_ms*interval '1 millisecond');
 v_duration_days:=p_duration_ms::numeric/86400000;
 v_ent_payload:=v_ent_payload||jsonb_build_object(
  'permanent',false,'lastOrderId',p_order_id,'orderId',coalesce(v_ent_payload->>'orderId',p_order_id),
  'source','payment','actionType','grant','actionReason','Бесплатный промокод VIP-заказа',
  'actionActor','payment','actionId',p_order_id,'actionDurationDays',v_duration_days
 );
 insert into public.entitlements(id,user_id,steam_id64,entitlement_type,status,display_name,expires_at,source_order_id,payload,created_at,updated_at)
 values(v_entitlement_id,p_user_id,v_steam_id64,'vip','grant_pending',v_display_name,v_end,p_order_id,v_ent_payload,p_now,p_now)
 on conflict(id) do update set user_id=excluded.user_id,steam_id64=excluded.steam_id64,status='grant_pending',
  display_name=excluded.display_name,expires_at=excluded.expires_at,source_order_id=excluded.source_order_id,
  processing_token=null,processing_until=null,revoke_to_status=null,payload=excluded.payload,updated_at=p_now;
 v_order_payload:=v_order_payload||jsonb_build_object(
  'paidAt',p_now,'vipStatus','grant_pending','vipReason','Бесплатный промокод VIP-заказа',
  'vipDurationDays',v_duration_days,'vipPermanent',false,'vipPeriodStartsAt',v_start,
  'vipPeriodEndsAt',v_end,'vipExpiresAt',v_end,'paymentMode','promo_code','paymentMethod','promo_code'
 );
 update public.orders set status='paid',provider='promo_code',provider_status='FREE',payment_method='promo_code',
  payload=v_order_payload,updated_at=p_now where id=p_order_id;
 update public.payment_idempotency set status='paid',updated_at=p_now where order_id=p_order_id and user_id=p_user_id;
 update public.checkout_locks set status='paid',expires_at=p_now,updated_at=p_now where user_id=p_user_id and order_id=p_order_id;
 return true;
end; $$;

revoke all on function public.reserve_free_vip_order(uuid,text,text,text,text,text,text,numeric,timestamptz,text,timestamptz) from public,anon,authenticated;
revoke all on function public.complete_free_vip_order(uuid,text,bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_free_vip_order(uuid,text,text,text,text,text,text,numeric,timestamptz,text,timestamptz) to service_role;
grant execute on function public.complete_free_vip_order(uuid,text,bigint,timestamptz) to service_role;
