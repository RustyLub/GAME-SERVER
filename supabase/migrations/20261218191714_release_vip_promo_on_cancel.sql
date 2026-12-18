create or replace function public.admin_update_promo_code(
  p_code text, p_new_code text, p_payload jsonb, p_status text, p_expires_at timestamptz,
  p_now timestamptz default clock_timestamp()
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_current public.promo_codes%rowtype; v_used integer; v_max integer; v_payload jsonb;
begin
  if p_code is null or p_code !~ '^[A-Z0-9_-]{3,32}$' or p_new_code is null or p_new_code !~ '^[A-Z0-9_-]{3,32}$'
    or p_payload is null or jsonb_typeof(p_payload)<>'object' or p_status not in ('active','inactive') or p_now is null then
    raise exception 'invalid_promo_update_arguments';
  end if;
  select * into v_current from public.promo_codes where code_normalized=p_code for update;
  if not found then return jsonb_build_object('error','promo_not_found'); end if;
  v_used:=greatest(0,coalesce((v_current.payload->>'usedCount')::integer,0));
  v_max:=greatest(0,coalesce((p_payload->>'maxUses')::integer,0));
  if v_max<1 or v_max<v_used then return jsonb_build_object('error','max_uses_below_used_count'); end if;
  if p_new_code<>p_code and v_used>0 then return jsonb_build_object('error','promo_was_used'); end if;
  v_payload:=p_payload||jsonb_build_object('code',p_new_code,'usedCount',v_used,'updatedAt',p_now);
  if p_new_code<>p_code then
    begin
      insert into public.promo_codes(id,code_normalized,status,expires_at,created_at,updated_at,payload)
      values(p_new_code,p_new_code,p_status,p_expires_at,v_current.created_at,p_now,v_payload);
    exception when unique_violation then return jsonb_build_object('error','code_exists');
    end;
    delete from public.promo_codes where id=v_current.id;
  else
    update public.promo_codes set status=p_status,expires_at=p_expires_at,payload=v_payload,updated_at=p_now where id=v_current.id;
  end if;
  return jsonb_build_object('promo',v_payload);
end;
$$;

create or replace function public.release_vip_promo_on_order_cancel()
returns trigger language plpgsql security invoker set search_path=public as $$
declare v_code text;
begin
  if old.status='pending' and new.status='canceled' and old.product_type='vip_queue_pass_10d' then
    v_code:=old.payload->>'promoCode';
    if v_code is not null then
      update public.promo_codes
      set payload=payload||jsonb_build_object(
        'usedCount',greatest(0,coalesce((payload->>'usedCount')::integer,0)-1),
        'updatedAt',coalesce(new.updated_at,clock_timestamp())
      ),
      updated_at=coalesce(new.updated_at,clock_timestamp())
      where code_normalized=v_code;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_release_vip_promo_on_cancel on public.orders;
create trigger orders_release_vip_promo_on_cancel
after update of status on public.orders
for each row
when (old.status is distinct from new.status)
execute function public.release_vip_promo_on_order_cancel();

revoke all on function public.release_vip_promo_on_order_cancel() from public,anon,authenticated;
