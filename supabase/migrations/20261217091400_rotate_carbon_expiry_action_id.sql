create or replace function public.carbon_claim_jobs(p_limit integer default 20,p_lease_ms integer default 60000,p_duration_ms bigint default 864000000,p_now timestamptz default clock_timestamp())
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_row public.entitlements%rowtype; v_payload jsonb; v_token uuid; v_expiry timestamptz; v_jobs jsonb:='[]'::jsonb; v_status text; v_permanent boolean;
begin
 if p_limit is null or p_limit<1 or p_limit>50 or p_lease_ms is null or p_lease_ms<1000 or p_lease_ms>300000 or p_duration_ms is null or p_duration_ms<60000 or p_duration_ms>31536000000 or p_now is null then raise exception 'invalid_carbon_claim_arguments'; end if;
 update public.entitlements set status='revoke_pending',revoke_to_status='expired',
  payload=payload||jsonb_build_object('actionType','expire','actionReason','Истёк срок действия','actionId',gen_random_uuid()::text),
  processing_token=null,processing_until=null,updated_at=p_now
 where status='active' and expires_at is not null and expires_at<=p_now and coalesce((payload->>'permanent')::boolean,false)=false;
 for v_row in select * from public.entitlements where status in('grant_pending','revoke_pending') and (processing_until is null or processing_until<=p_now)
  order by created_at asc limit p_limit for update skip locked
 loop
  v_payload:=coalesce(v_row.payload,'{}'::jsonb); v_status:=v_row.status; v_permanent:=coalesce((v_payload->>'permanent')::boolean,false); v_expiry:=v_row.expires_at;
  if v_status='grant_pending' and not v_permanent and v_expiry is null then v_expiry:=p_now+(p_duration_ms*interval '1 millisecond'); end if;
  if v_status='grant_pending' and not v_permanent and v_expiry<=p_now then update public.entitlements set status='revoke_pending',revoke_to_status='expired',processing_token=null,processing_until=null,updated_at=p_now where id=v_row.id; continue; end if;
  v_token:=gen_random_uuid();
  update public.entitlements set expires_at=case when v_status='grant_pending' and not v_permanent then v_expiry else expires_at end,
   processing_token=v_token,processing_until=p_now+(p_lease_ms*interval '1 millisecond'),
   payload=v_payload||jsonb_build_object('deliveryAttempts',coalesce((v_payload->>'deliveryAttempts')::integer,0)+1),updated_at=p_now where id=v_row.id;
  v_jobs:=v_jobs||jsonb_build_array(jsonb_build_object('id',v_row.id,'type',case when v_status='grant_pending' then 'grant' else 'expire' end,
   'steamId64',v_row.steam_id64,'displayName',coalesce(v_row.display_name,'Rusty.Lub Player'),
   'orderId',coalesce(v_payload->>'lastOrderId',v_row.source_order_id,v_payload->>'orderId',v_row.id),
   'expiresAt',case when v_permanent then null else v_expiry end,'permanent',v_permanent,'reason',coalesce(v_payload->>'actionReason',''),
   'actionType',coalesce(v_payload->>'actionType',''),'leaseToken',v_token));
 end loop; return v_jobs;
end; $$;
