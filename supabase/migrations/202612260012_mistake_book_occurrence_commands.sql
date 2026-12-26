begin;

create function mb_private.occurrence_snapshot(item public.mb_occurrences)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(item) || jsonb_build_object('sources', coalesce((
    select jsonb_agg(jsonb_build_object('document_id', s.document_id, 'page', s.page, 'question', s.question, 'note', s.note)
      order by s.document_id, s.page, s.question, s.note)
    from public.mb_occurrence_sources s where (s.user_id, s.occurrence_id) = ((item).user_id, (item).id)
  ), '[]'))
$$;

create function mb_private.write_occurrence(p_record_id uuid, p_record_revision integer, p_occurrence_id uuid, p_occurrence_revision integer,
  p_request_id uuid, p_action text, p_fields jsonb, p_sources jsonb, p_pattern_id uuid, p_pattern_title text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_records;
  occurrence public.mb_occurrences;
  receipt public.mb_occurrence_history;
  diagnosis public.mb_occurrences;
  before_state jsonb;
  result jsonb;
  primary_pattern uuid := p_pattern_id;
  title text := nullif(mb_private.trim_whitespace(p_pattern_title), '');
  reason text := nullif(mb_private.trim_whitespace(p_reason), '');
  input jsonb := jsonb_build_array(p_record_id, p_record_revision, p_occurrence_id, p_occurrence_revision,
    p_action, p_fields, p_sources, p_pattern_id, p_pattern_title, p_reason);
begin
  if p_request_id is null or p_occurrence_id is null or p_action is null or p_action not in ('draft', 'confirm', 'correct', 'void') then
    raise exception 'Invalid occurrence action' using errcode = '22023';
  end if;
  select h.* into receipt from public.mb_occurrence_history h where h.user_id = owner_id and h.request_id = p_request_id;
  if found then
    if receipt.request is distinct from input then raise exception 'Occurrence request ID was already used' using errcode = '23505'; end if;
    return receipt.record_result;
  end if;

  item := mb_private.lock_record(p_record_id, p_record_revision);
  select o.* into occurrence from public.mb_occurrences o
    where o.user_id = owner_id and o.record_id = item.id and o.id = p_occurrence_id for update;
  if (not found and (p_occurrence_revision is not null or p_action in ('correct', 'void')))
    or (occurrence.id is not null and occurrence.revision is distinct from p_occurrence_revision) then
    raise exception 'Occurrence revision conflict';
  end if;
  if occurrence.voided_at is not null
    or (p_action in ('draft', 'confirm') and occurrence.confirmed_at is not null)
    or (p_action = 'correct' and occurrence.confirmed_at is null) then
    raise exception 'Invalid occurrence transition' using errcode = '22023';
  end if;
  if p_action in ('correct', 'void') and (reason is null or char_length(reason) > 1000) then
    raise exception 'Enter a correction or void reason' using errcode = '22023';
  end if;
  if occurrence.id is not null then before_state := mb_private.occurrence_snapshot(occurrence); end if;

  if p_action <> 'void' then
    if jsonb_typeof(p_fields) is distinct from 'object' or jsonb_typeof(p_sources) is distinct from 'array'
      or octet_length(p_fields::text) > 192000 or octet_length(p_sources::text) > 100000 then
      raise exception 'Invalid diagnosis or citations' using errcode = '22023';
    end if;
    if jsonb_array_length(p_sources) > 20 or exists (
      select 1 from jsonb_each(p_fields) f where f.key not in ('wrong_step','evidence','category','cause','correction',
        'rule_trigger','rule_action','rule_verification') or jsonb_typeof(f.value) not in ('string','null')
    ) then raise exception 'Invalid diagnosis or citations' using errcode = '22023'; end if;
    if exists (
      select 1 from jsonb_to_recordset(p_sources) s(document_id uuid)
      where not exists (
        select 1 from public.mb_documents d join public.mb_files f on (f.user_id, f.id) = (d.user_id, d.file_id)
        where d.user_id = owner_id and d.id = s.document_id and f.state = 'ready'
      )
    ) then raise exception 'Citation document is unavailable' using errcode = 'P0002'; end if;
    select nullif(mb_private.trim_whitespace(p_fields->>'wrong_step'), ''), nullif(mb_private.trim_whitespace(p_fields->>'evidence'), ''),
      nullif(mb_private.trim_whitespace(p_fields->>'category'), ''), nullif(mb_private.trim_whitespace(p_fields->>'cause'), ''),
      nullif(mb_private.trim_whitespace(p_fields->>'correction'), ''), nullif(mb_private.trim_whitespace(p_fields->>'rule_trigger'), ''),
      nullif(mb_private.trim_whitespace(p_fields->>'rule_action'), ''), nullif(mb_private.trim_whitespace(p_fields->>'rule_verification'), '')
    into diagnosis.wrong_step, diagnosis.evidence, diagnosis.category, diagnosis.cause, diagnosis.correction,
      diagnosis.rule_trigger, diagnosis.rule_action, diagnosis.rule_verification;
  end if;

  if p_action = 'confirm' then
    if (p_pattern_id is null) = (title is null) then
      raise exception 'Choose exactly one primary Pattern' using errcode = '22023';
    end if;
    if title is not null then
      primary_pattern := gen_random_uuid();
      insert into public.mb_patterns (id, user_id, title) values (primary_pattern, owner_id, title);
    else
      update public.mb_patterns p set title = p.title where p.user_id = owner_id and p.id = primary_pattern;
      if not found then raise exception 'Pattern is unavailable' using errcode = 'P0002'; end if;
    end if;
  elsif p_pattern_id is not null or title is not null then
    raise exception 'Primary Pattern can only be set at confirmation' using errcode = '22023';
  end if;

  if p_action = 'void' then
    if occurrence.pattern_id is not null then
      update public.mb_patterns p set title = p.title where p.user_id = owner_id and p.id = occurrence.pattern_id;
    end if;
    update public.mb_occurrences o set voided_at = now()
      where o.user_id = owner_id and o.id = occurrence.id returning * into occurrence;
  elsif occurrence.id is null then
    insert into public.mb_occurrences (id, user_id, record_id, observed_at, wrong_step, evidence, category, cause,
      correction, rule_trigger, rule_action, rule_verification, pattern_id, confirmed_at)
    values (p_occurrence_id, owner_id, item.id, coalesce(item.observed_at, item.captured_at), diagnosis.wrong_step,
      diagnosis.evidence, diagnosis.category, diagnosis.cause, diagnosis.correction, diagnosis.rule_trigger,
      diagnosis.rule_action, diagnosis.rule_verification, primary_pattern, case when p_action = 'confirm' then now() end)
    returning * into occurrence;
  else
    update public.mb_occurrences o set wrong_step = diagnosis.wrong_step, evidence = diagnosis.evidence,
      category = diagnosis.category, cause = diagnosis.cause, correction = diagnosis.correction,
      rule_trigger = diagnosis.rule_trigger, rule_action = diagnosis.rule_action, rule_verification = diagnosis.rule_verification,
      pattern_id = coalesce(primary_pattern, o.pattern_id),
      confirmed_at = case when p_action = 'confirm' then now() else o.confirmed_at end
      where o.user_id = owner_id and o.id = occurrence.id returning * into occurrence;
  end if;

  if p_action <> 'void' then
    delete from public.mb_occurrence_sources s where s.user_id = owner_id and s.occurrence_id = occurrence.id;
    insert into public.mb_occurrence_sources (user_id, occurrence_id, document_id, page, question, note)
      select owner_id, occurrence.id, s.document_id, s.page, nullif(mb_private.trim_whitespace(s.question), ''),
        nullif(mb_private.trim_whitespace(s.note), '')
      from jsonb_to_recordset(p_sources) s(document_id uuid, page integer, question text, note text);
  end if;

  update public.mb_records r set workflow = case
    when r.workflow = 'inbox' and p_action <> 'void' then 'analysing'
    when r.workflow = 'complete' and (p_action in ('draft', 'confirm')
      or not mb_private.record_ready_to_finish(owner_id, r.id)) then 'analysing'
    else r.workflow end
    where r.user_id = owner_id and r.id = item.id returning * into item;
  result := jsonb_build_object('id', item.id, 'user_id', item.user_id, 'revision', item.revision, 'workflow', item.workflow);
  insert into public.mb_occurrence_history (user_id, request_id, occurrence_id, action, reason, request, before_state,
    after_state, record_result) values (owner_id, p_request_id, occurrence.id, p_action, reason, input, before_state,
    mb_private.occurrence_snapshot(occurrence), result);
  return result;
end $$;

create function public.mb_write_occurrence(p_record_id uuid, p_record_revision integer, p_occurrence_id uuid, p_occurrence_revision integer,
  p_request_id uuid, p_action text, p_fields jsonb, p_sources jsonb, p_pattern_id uuid, p_pattern_title text, p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select mb_private.write_occurrence(p_record_id, p_record_revision, p_occurrence_id, p_occurrence_revision,
    p_request_id, p_action, p_fields, p_sources, p_pattern_id, p_pattern_title, p_reason)
$$;

create function public.mb_record_diagnosis(p_record uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'occurrences', coalesce((
      select jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'sources', coalesce((select jsonb_agg(jsonb_build_object('document_id', s.document_id, 'page', s.page,
          'question', s.question, 'note', s.note) order by s.document_id, s.page, s.question, s.note)
          from public.mb_occurrence_sources s where (s.user_id, s.occurrence_id) = (o.user_id, o.id)), '[]'),
        'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.request_id, 'action', h.action, 'reason', h.reason,
          'before', h.before_state, 'after', h.after_state, 'created_at', h.created_at) order by h.created_at, h.request_id)
          from public.mb_occurrence_history h where (h.user_id, h.occurrence_id) = (o.user_id, o.id)
            and h.action <> 'draft'), '[]')
      ) order by o.created_at, o.id)
      from public.mb_occurrences o where o.user_id = (select auth.uid()) and o.record_id = p_record
    ), '[]'),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title) order by lower(p.title), p.id)
      from public.mb_patterns p where p.user_id = (select auth.uid())), '[]')
  )
$$;

create function mb_private.finish_record(p_id uuid, p_revision integer)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare item public.mb_records := mb_private.lock_record(p_id, p_revision);
begin
  if item.workflow <> 'complete' then
    update public.mb_records r set workflow = 'complete'
      where r.user_id = item.user_id and r.id = item.id returning * into item;
  end if;
  return item;
end $$;

create function public.mb_finish_record(p_id uuid, p_revision integer)
returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.finish_record(p_id, p_revision)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text) owner to mb_record_writer;
alter function mb_private.finish_record(uuid, integer) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function mb_private.occurrence_snapshot(public.mb_occurrences) from public, anon, authenticated, service_role;
grant execute on function mb_private.occurrence_snapshot(public.mb_occurrences) to mb_record_writer;
revoke all on function
  mb_private.write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text),
  public.mb_write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text),
  public.mb_record_diagnosis(uuid), mb_private.finish_record(uuid, integer), public.mb_finish_record(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text),
  public.mb_write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text),
  public.mb_record_diagnosis(uuid), mb_private.finish_record(uuid, integer), public.mb_finish_record(uuid, integer)
  to authenticated;

notify pgrst, 'reload schema';
commit;
