create or replace function public.admin_update_app_user_role(
  p_steam_id64 text,
  p_role text,
  p_actor_uid text,
  p_actor_role text
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_target public.app_users%rowtype;
  v_actor_id uuid;
begin
  if p_steam_id64 !~ '^\\d{17}$' or p_role not in ('admin','moderator','user')
     or p_actor_role not in ('owner','admin')
     or p_actor_uid !~ '^steam_\\d{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_role_update');
  end if;
  if p_actor_uid = 'steam_' || p_steam_id64 then
    return jsonb_build_object('ok',false,'error','cannot_change_own_role');
  end if;
  select * into v_target from public.app_users where steam_id64=p_steam_id64 for update;
  if not found then return jsonb_build_object('ok',false,'error','supabase_user_not_found'); end if;
  if v_target.role='owner' then return jsonb_build_object('ok',false,'error','owner_only'); end if;
  if p_actor_role='admin' and (v_target.role='admin' or p_role='admin') then
    return jsonb_build_object('ok',false,'error','owner_only');
  end if;
  select id into v_actor_id from public.app_users where steam_id64=substring(p_actor_uid from 7 for 17) limit 1;
  update public.app_users set role=p_role,updated_at=now() where id=v_target.id;
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'role','steam_'||p_steam_id64,
    jsonb_build_object('role',p_role,'previous_role',coalesce(v_target.role,'user'),'actor_user_id',v_actor_id,'target_user_id',v_target.id));
  return jsonb_build_object('ok',true,'previousRole',coalesce(v_target.role,'user'),'role',p_role);
end;
$$;

create or replace function public.admin_set_app_user_ban(
  p_steam_id64 text,
  p_reason text,
  p_days integer,
  p_actor_uid text,
  p_actor_role text
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_target public.app_users%rowtype;
  v_actor_id uuid;
  v_expires_at timestamptz;
begin
  if p_steam_id64 !~ '^\\d{17}$' or length(btrim(coalesce(p_reason,''))) < 3
     or p_days < 0 or p_days > 3650 or p_actor_role not in ('owner','admin','moderator')
     or p_actor_uid !~ '^steam_\\d{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_supabase_ban');
  end if;
  select * into v_target from public.app_users where steam_id64=p_steam_id64 for update;
  if not found then return jsonb_build_object('ok',false,'error','supabase_user_not_found'); end if;
  if v_target.role='owner'
     or (p_actor_role='moderator' and v_target.role<>'user')
     or (p_actor_role='admin' and v_target.role='admin') then
    return jsonb_build_object('ok',false,'error','moderator_user_only');
  end if;
  select id into v_actor_id from public.app_users where steam_id64=substring(p_actor_uid from 7 for 17) limit 1;
  v_expires_at := case when p_days=0 then null else now() + make_interval(days => p_days) end;
  insert into public.bans(user_id,status,reason,expires_at,issued_by,metadata,updated_at)
  values(v_target.id,'active',btrim(p_reason),v_expires_at,v_actor_id,jsonb_build_object('actor_uid',p_actor_uid),now())
  on conflict(user_id) do update set status='active',reason=excluded.reason,expires_at=excluded.expires_at,
    issued_by=excluded.issued_by,metadata=excluded.metadata,updated_at=excluded.updated_at;
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'ban','steam_'||p_steam_id64,
    jsonb_build_object('reason',btrim(p_reason),'days',p_days,'expires_at',v_expires_at,'actor_user_id',v_actor_id,'target_user_id',v_target.id));
  return jsonb_build_object('ok',true,'expiresAt',v_expires_at);
end;
$$;

create or replace function public.admin_revoke_app_user_ban(
  p_steam_id64 text,
  p_actor_uid text,
  p_actor_role text
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_target public.app_users%rowtype;
  v_actor_id uuid;
  v_changed integer;
begin
  if p_steam_id64 !~ '^\\d{17}$' or p_actor_role not in ('owner','admin','moderator')
     or p_actor_uid !~ '^steam_\\d{17}$' then
    return jsonb_build_object('ok',false,'error','invalid_supabase_ban');
  end if;
  select * into v_target from public.app_users where steam_id64=p_steam_id64 for update;
  if not found then return jsonb_build_object('ok',false,'error','supabase_user_not_found'); end if;
  if v_target.role='owner'
     or (p_actor_role='moderator' and v_target.role<>'user')
     or (p_actor_role='admin' and v_target.role='admin') then
    return jsonb_build_object('ok',false,'error','moderator_user_only');
  end if;
  select id into v_actor_id from public.app_users where steam_id64=substring(p_actor_uid from 7 for 17) limit 1;
  update public.bans set status='revoked',updated_at=now() where user_id=v_target.id and status='active';
  get diagnostics v_changed = row_count;
  insert into public.admin_audit(actor_uid,action,target,payload)
  values(p_actor_uid,'unban','steam_'||p_steam_id64,
    jsonb_build_object('actor_user_id',v_actor_id,'target_user_id',v_target.id,'changed',v_changed));
  return jsonb_build_object('ok',true,'changed',v_changed>0);
end;
$$;

revoke all on function public.admin_update_app_user_role(text,text,text,text) from public, anon, authenticated;
revoke all on function public.admin_set_app_user_ban(text,text,integer,text,text) from public, anon, authenticated;
revoke all on function public.admin_revoke_app_user_ban(text,text,text) from public, anon, authenticated;
grant execute on function public.admin_update_app_user_role(text,text,text,text) to service_role;
grant execute on function public.admin_set_app_user_ban(text,text,integer,text,text) to service_role;
grant execute on function public.admin_revoke_app_user_ban(text,text,text) to service_role;
