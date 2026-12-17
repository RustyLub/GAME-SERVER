CREATE OR REPLACE FUNCTION public.admin_add_order_message(p_order_id text, p_message_id text, p_author_uid text, p_role text, p_type text, p_message text, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
  v_payload jsonb;
begin
  if p_type not in ('public','internal') or length(trim(coalesce(p_message,''))) not between 1 and 2000 then
    return jsonb_build_object('ok',false,'error','invalid_message');
  end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
  v_payload:=jsonb_build_object('type',p_type,'message',p_message,'author',p_author_uid,'role',p_role,'createdAt',p_now);
  insert into public.admin_messages(order_id,message_id,author_uid,created_at,payload)
  values(p_order_id,p_message_id,p_author_uid,p_now,v_payload);
  if p_type='public' then
    update public.orders
      set payload=jsonb_set(
        coalesce(payload,'{}'::jsonb),
        '{customerReplies}',
        (select coalesce(jsonb_agg(item),'[]'::jsonb) from (
          select value as item from jsonb_array_elements(
            case when jsonb_typeof(payload->'customerReplies')='array' then payload->'customerReplies' else '[]'::jsonb end
          ) with ordinality as existing(value,ordinality)
          order by ordinality desc limit 49
        ) previous) || jsonb_build_array(v_payload),
        true
      ), updated_at=p_now
    where id=p_order_id;
  end if;
  insert into public.admin_audit(actor_uid,action,target,created_at,payload)
  values(p_author_uid,case when p_type='public' then 'order_public_reply' else 'order_internal_note' end,p_order_id,p_now,jsonb_build_object('type',p_type,'role',p_role));
  return jsonb_build_object('ok',true,'type',p_type);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_retry_order_delivery(p_order_id text, p_actor_uid text, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
  v_entitlement public.entitlements%rowtype;
  v_active boolean;
begin
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
  if v_order.status<>'paid' then return jsonb_build_object('ok',false,'error','order_not_paid'); end if;
  if v_order.user_id is null then return jsonb_build_object('ok',false,'error','order_user_missing'); end if;
  select exists(
    select 1 from public.entitlements e
    where e.user_id=v_order.user_id and e.entitlement_type='vip' and e.status='active'
      and (coalesce((e.payload->>'permanent')::boolean,false) or e.expires_at>p_now)
  ) into v_active;
  if v_active then return jsonb_build_object('ok',false,'error','vip_already_active'); end if;
  select * into v_entitlement from public.entitlements e
    where e.user_id=v_order.user_id and e.entitlement_type='vip' and e.status='grant_pending'
    order by e.updated_at desc limit 1 for update;
  if not found then return jsonb_build_object('ok',false,'error','pending_vip_entitlement_not_found'); end if;
  update public.entitlements
    set processing_token=null,processing_until=p_now,
        payload=jsonb_set(jsonb_set(coalesce(payload,'{}'::jsonb),'{actionType}','"grant"'::jsonb,true),'{actionReason}','"Повторная выдача из админ-панели"'::jsonb,true),
        updated_at=p_now
    where id=v_entitlement.id;
  update public.orders
    set payload=jsonb_set(jsonb_set(jsonb_set(coalesce(payload,'{}'::jsonb),'{vipStatus}','"grant_pending"'::jsonb,true),'{vipDeliveryError}','null'::jsonb,true),'{fulfillmentStatus}','"pending"'::jsonb,true),
        updated_at=p_now
    where id=p_order_id;
  insert into public.admin_audit(actor_uid,action,target,created_at,payload)
  values(p_actor_uid,'order_delivery_retry',p_order_id,p_now,'{}'::jsonb);
  return jsonb_build_object('ok',true,'retryQueued',true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_update_order_fields(p_order_id text, p_actor_uid text, p_status text DEFAULT NULL::text, p_fulfillment_status text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
  v_payload jsonb;
begin
  if p_status is null and p_fulfillment_status is null then return jsonb_build_object('ok',false,'error','empty_order_update'); end if;
  if p_status is not null and p_status not in ('pending','paid','canceled','cancelled','refunded','expired') then return jsonb_build_object('ok',false,'error','invalid_order_status'); end if;
  if p_fulfillment_status is not null and p_fulfillment_status not in ('issued_manual','failed','pending') then return jsonb_build_object('ok',false,'error','invalid_fulfillment_status'); end if;
  select * into v_order from public.orders where id=p_order_id for update;
  if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;
  if p_status='refunded' and v_order.status<>'paid' then return jsonb_build_object('ok',false,'error','only_paid_orders_can_be_marked_refunded'); end if;
  v_payload:=coalesce(v_order.payload,'{}'::jsonb);
  if p_fulfillment_status is not null then
    v_payload:=jsonb_set(v_payload,'{fulfillmentStatus}',to_jsonb(p_fulfillment_status),true);
    v_payload:=jsonb_set(v_payload,'{fulfillmentUpdatedBy}',to_jsonb(p_actor_uid),true);
    v_payload:=jsonb_set(v_payload,'{fulfillmentUpdatedAt}',to_jsonb(p_now),true);
  end if;
  if p_status is not null then
    v_payload:=jsonb_set(v_payload,'{statusUpdatedBy}',to_jsonb(p_actor_uid),true);
    v_payload:=jsonb_set(v_payload,'{statusUpdatedAt}',to_jsonb(p_now),true);
  end if;
  update public.orders set status=coalesce(p_status,status),payload=v_payload,updated_at=p_now where id=p_order_id;
  insert into public.admin_audit(actor_uid,action,target,created_at,payload)
  values(p_actor_uid,'order_update',p_order_id,p_now,jsonb_build_object('status',p_status,'fulfillmentStatus',p_fulfillment_status));
  return jsonb_build_object('ok',true,'id',p_order_id,'status',coalesce(p_status,v_order.status),'payload',v_payload);
end;
$function$
;

revoke all on function public.admin_add_order_message(p_order_id text, p_message_id text, p_author_uid text, p_role text, p_type text, p_message text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.admin_add_order_message(p_order_id text, p_message_id text, p_author_uid text, p_role text, p_type text, p_message text, p_now timestamp with time zone) to service_role;
revoke all on function public.admin_retry_order_delivery(p_order_id text, p_actor_uid text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.admin_retry_order_delivery(p_order_id text, p_actor_uid text, p_now timestamp with time zone) to service_role;
revoke all on function public.admin_update_order_fields(p_order_id text, p_actor_uid text, p_status text, p_fulfillment_status text, p_now timestamp with time zone) from public, anon, authenticated;
grant execute on function public.admin_update_order_fields(p_order_id text, p_actor_uid text, p_status text, p_fulfillment_status text, p_now timestamp with time zone) to service_role;
