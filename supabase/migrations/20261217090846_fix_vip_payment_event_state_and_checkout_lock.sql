create or replace function public.finalize_vip_order(p_user_id uuid,p_order_id text,p_provider_transaction_id text,p_provider_status text,p_redirect_url text,p_payment_method text,p_now timestamptz default clock_timestamp())
returns boolean language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_lock public.checkout_locks%rowtype; v_request public.payment_idempotency%rowtype;
begin
 select * into v_order from public.orders where id=p_order_id and user_id=p_user_id for update;
 if not found or v_order.status<>'creating' or v_order.expires_at<=p_now then return false; end if;
 select * into v_lock from public.checkout_locks where user_id=p_user_id for update;
 if not found then return false; end if;
 select * into v_request from public.payment_idempotency where order_id=p_order_id and user_id=p_user_id for update;
 if not found or v_request.status<>'creating' or v_lock.user_id is null or v_lock.order_id<>p_order_id or v_lock.status<>'creating' or v_lock.expires_at<=p_now then return false; end if;
 update public.orders set status='pending',provider='platega',provider_transaction_id=p_provider_transaction_id,provider_status=coalesce(p_provider_status,'PENDING'),redirect_url=p_redirect_url,payment_method=p_payment_method,updated_at=p_now where id=p_order_id;
 update public.checkout_locks set status='pending',updated_at=p_now where user_id=p_user_id;
 update public.payment_idempotency set status='created',redirect_url=p_redirect_url,updated_at=p_now where order_id=p_order_id;
 return true;
end; $$;

create or replace function public.apply_vip_payment_event(p_order_id text,p_provider_transaction_id text,p_provider_status text,p_event_key text,p_refund_id text,p_refunded_amount numeric,p_fully_refunded boolean,p_duration_ms bigint default 864000000,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_entitlement public.entitlements%rowtype; v_event_inserted integer;
 v_order_status text; v_order_payload jsonb; v_ent_payload jsonb; v_permanent boolean; v_blocked boolean; v_dispute_resolved boolean;
 v_start timestamptz; v_end timestamptz; v_current_expiry timestamptz; v_entitlement_id text; v_previous_provider_status text;
begin
 if p_order_id is null or p_provider_transaction_id is null or p_provider_status not in ('CONFIRMED','CANCELED','CHARGEBACKED','PARTIALLY_REFUNDED','DISPUTED') or p_event_key is null
  or p_refunded_amount is null or p_refunded_amount<0 or p_fully_refunded is null or p_duration_ms is null or p_duration_ms<60000 or p_now is null then raise exception 'invalid_vip_payment_event'; end if;
 select * into v_order from public.orders where id=p_order_id for update;
 if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
 if v_order.provider<>'platega' or v_order.provider_transaction_id<>p_provider_transaction_id or v_order.product_type<>'vip_queue_pass_10d' then return jsonb_build_object('ok',false,'error','payment_order_mismatch'); end if;
 insert into public.payment_events(event_key,order_id,provider,event_type,payload,received_at) values(p_event_key,p_order_id,'platega',p_provider_status,
  jsonb_build_object('providerTransactionId',p_provider_transaction_id,'refundId',p_refund_id,'refundedAmount',p_refunded_amount),p_now) on conflict(event_key) do nothing;
 get diagnostics v_event_inserted=row_count; v_order_payload:=coalesce(v_order.payload,'{}'::jsonb); v_previous_provider_status:=v_order_payload->>'lastProviderStatus';
 if v_event_inserted=0 or (p_provider_status='CONFIRMED' and v_previous_provider_status='CONFIRMED') then return jsonb_build_object('ok',true,'duplicate',true,'status',v_order.status); end if;
 v_order_status:=case p_provider_status when 'CONFIRMED' then 'paid' when 'CANCELED' then 'canceled' when 'DISPUTED' then 'disputed' when 'CHARGEBACKED' then 'chargebacked' else case when p_fully_refunded then 'refunded' else 'partially_refunded' end end;
 v_order_payload:=v_order_payload||jsonb_build_object('lastProviderStatus',p_provider_status,'refundedAmount',p_refunded_amount,'lastRefundId',p_refund_id);
 if p_provider_status='CONFIRMED' then v_order_payload:=v_order_payload||jsonb_build_object('paidAt',p_now,'vipStatus','grant_pending','vipReason','Оплата VIP-заказа','vipPermanent',false); end if;
 if p_provider_status='CONFIRMED' then
  select * into v_entitlement from public.entitlements where user_id=v_order.user_id and steam_id64=(v_order_payload->>'steamId64') and entitlement_type='vip' order by expires_at desc nulls last,updated_at desc limit 1 for update;
  if found then
   v_entitlement_id:=v_entitlement.id; v_ent_payload:=coalesce(v_entitlement.payload,'{}'::jsonb); v_permanent:=coalesce((v_ent_payload->>'permanent')::boolean,false);
   v_dispute_resolved:=v_previous_provider_status='DISPUTED' and (v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status='suspended'));
   v_blocked:=not v_dispute_resolved and (v_entitlement.status='suspended' or (v_entitlement.status='revoke_pending' and v_entitlement.revoke_to_status in ('suspended','revoked')));
   v_current_expiry:=v_entitlement.expires_at;
  else v_entitlement_id:='steam_'||(v_order_payload->>'steamId64'); v_ent_payload:='{}'::jsonb; v_permanent:=false; v_dispute_resolved:=false; v_blocked:=false; v_current_expiry:=null; end if;
  if v_blocked or v_permanent then v_order_payload:=v_order_payload||jsonb_build_object('deliveryReviewRequired',true,'vipStatus','delivery_review_required');
  else
   if v_dispute_resolved then
    if v_current_expiry is not null and v_current_expiry>p_now then v_start:=coalesce(nullif(v_order_payload->>'vipPeriodStartsAt','')::timestamptz,v_current_expiry-(p_duration_ms*interval '1 millisecond')); if v_start>=v_current_expiry then v_start:=v_current_expiry-(p_duration_ms*interval '1 millisecond'); end if; v_end:=v_current_expiry; end if;
   else v_start:=case when v_current_expiry>p_now then v_current_expiry else p_now end; v_end:=v_start+(p_duration_ms*interval '1 millisecond'); end if;
   if v_end is null or v_end<=p_now then
    v_order_payload:=v_order_payload||jsonb_build_object('vipStatus','expired');
    if v_entitlement_id is not null and v_entitlement_id<>('steam_'||(v_order_payload->>'steamId64')) then update public.entitlements set status='revoke_pending',revoke_to_status='expired',processing_token=null,processing_until=null,updated_at=p_now where id=v_entitlement_id; end if;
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
