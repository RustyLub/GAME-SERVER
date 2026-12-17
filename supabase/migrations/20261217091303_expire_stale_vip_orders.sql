create or replace function public.expire_stale_vip_orders(p_limit integer default 100,p_now timestamptz default clock_timestamp())
returns integer language plpgsql security invoker set search_path=public as $$
declare v_order public.orders%rowtype; v_promo_code text; v_count integer:=0;
begin
 if p_limit is null or p_limit<1 or p_limit>500 or p_now is null then raise exception 'invalid_expired_order_arguments'; end if;
 for v_order in
  select * from public.orders where product_type='vip_queue_pass_10d' and status in ('creating','pending')
   and expires_at is not null and expires_at<=p_now order by expires_at asc limit p_limit for update skip locked
 loop
  v_promo_code:=v_order.payload->>'promoCode';
  if v_promo_code is not null then
   update public.promo_codes set payload=payload||jsonb_build_object('usedCount',greatest(0,coalesce((payload->>'usedCount')::integer,0)-1),'updatedAt',p_now),
    updated_at=p_now where code_normalized=v_promo_code;
  end if;
  update public.orders set status='expired',updated_at=p_now where id=v_order.id;
  update public.payment_idempotency set status='expired',updated_at=p_now where order_id=v_order.id and status in ('creating','created');
  update public.checkout_locks set status='expired',expires_at=p_now,updated_at=p_now where user_id=v_order.user_id and order_id=v_order.id;
  v_count:=v_count+1;
 end loop;
 return v_count;
end; $$;
revoke all on function public.expire_stale_vip_orders(integer,timestamptz) from public,anon,authenticated;
grant execute on function public.expire_stale_vip_orders(integer,timestamptz) to service_role;
