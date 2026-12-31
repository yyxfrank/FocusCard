begin;

alter table public.mb_ai_diagnosis_acceptances
  drop constraint mb_ai_diagnosis_acceptances_provider_check,
  add constraint mb_ai_diagnosis_acceptances_provider_check
    check (provider in ('openai', 'gemini', 'deepseek'));

create or replace function public.mb_apply_ai_diagnosis(p_owner uuid, p_ticket jsonb, p_fields jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  record_id uuid := (p_ticket->>'record')::uuid;
  target_id uuid := (p_ticket->>'target')::uuid;
  approval_id uuid := (p_ticket->>'request')::uuid;
  occurrence_id uuid := coalesce(target_id, approval_id);
  current_context jsonb;
  accepted public.mb_ai_diagnosis_acceptances;
  previous public.mb_occurrence_history;
  fields jsonb;
  sources jsonb;
  action text;
  result jsonb;
  fields_hash bytea := sha256(convert_to(p_fields::text, 'UTF8'));
begin
  if p_owner is null or approval_id is null or jsonb_typeof(p_fields) is distinct from 'object'
    or p_fields = '{}'::jsonb or octet_length(p_fields::text) > 192000 or exists (
      select 1 from jsonb_each(p_fields) f
      where f.key not in ('wrong_step','evidence','category','cause','correction','rule_trigger','rule_action','rule_verification')
        or jsonb_typeof(f.value) <> 'string' or char_length(f.value #>> '{}') > 4000
    ) then
    raise exception 'Invalid approved diagnosis fields' using errcode = '22023';
  end if;

  perform set_config('request.jwt.claim.sub', p_owner::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_owner, 'role', 'authenticated')::text, true);
  perform mb_private.lock_file_owner();

  select a.* into accepted from public.mb_ai_diagnosis_acceptances a
    where a.user_id = p_owner and a.request_id = approval_id;
  if found then
    select h.* into strict previous from public.mb_occurrence_history h
      where h.user_id = p_owner and h.request_id = approval_id;
    if accepted.approved_fields_hash is distinct from fields_hash then
      raise exception 'This diagnosis was already saved' using errcode = '23505';
    end if;
    return previous.record_result;
  end if;

  perform mb_private.lock_record(record_id, (p_ticket->>'revision')::integer);
  current_context := public.mb_ai_context(record_id, target_id);
  if current_context is null
    or current_context->>'attachment_version' is distinct from p_ticket->>'attachment_version'
    or current_context#>>'{occurrence,revision}' is distinct from p_ticket->>'target_revision' then
    raise exception 'AI diagnosis evidence has changed' using errcode = '40001';
  end if;

  fields := coalesce(nullif(current_context->'occurrence', 'null') - 'id' - 'revision', '{}'::jsonb) || p_fields;
  select coalesce(jsonb_agg(jsonb_build_object('document_id', s.document_id, 'page', s.page,
    'question', s.question, 'note', s.note) order by s.document_id, s.page, s.question, s.note), '[]')
    into sources from public.mb_occurrence_sources s where s.user_id = p_owner and s.occurrence_id = target_id;
  action := case when exists (
    select 1 from public.mb_occurrences o where o.user_id = p_owner and o.id = target_id and o.confirmed_at is not null
  ) then 'correct' else 'draft' end;
  result := mb_private.write_occurrence(record_id, (p_ticket->>'revision')::integer, occurrence_id,
    (p_ticket->>'target_revision')::integer, approval_id, action, fields, sources, null, null,
    case when action = 'correct' then 'User approved an AI-assisted diagnosis correction' end);
  insert into public.mb_ai_diagnosis_acceptances
    (user_id, request_id, occurrence_id, provider, model, approved_fields_hash, generated_at)
    values (p_owner, approval_id, occurrence_id, coalesce(p_ticket->>'provider', 'openai'), p_ticket->>'model', fields_hash, (p_ticket->>'generated_at')::timestamptz);
  return result;
end
$$;

notify pgrst, 'reload schema';
commit;
