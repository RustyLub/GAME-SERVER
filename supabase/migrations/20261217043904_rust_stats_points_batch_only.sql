do $$
declare v_definition text;
begin
  v_definition := pg_get_functiondef('public.ingest_rust_stats_event(text,text,jsonb,jsonb)'::regprocedure);
  if position('if v_delta > 0 then' in v_definition)=0 then
    raise exception 'expected activity reward condition was not found';
  end if;
  v_definition := replace(
    v_definition,
    'if v_delta > 0 then',
    'if p_event_type = ''stats_batch'' and coalesce((p_points_settings->>''enabled'')::boolean,true) and v_delta > 0 then'
  );
  execute v_definition;
end $$;
