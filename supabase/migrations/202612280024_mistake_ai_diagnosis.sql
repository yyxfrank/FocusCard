begin;

create table public.mb_ai_diagnosis_acceptances (
  user_id uuid not null,
  request_id uuid not null,
  occurrence_id uuid not null,
  provider text not null check (provider = 'openai'),
  model text not null check (model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$'),
  approved_fields_hash bytea not null,
  generated_at timestamptz not null,
  confirmed_at timestamptz not null default now(),
  primary key (user_id, request_id),
  foreign key (user_id, occurrence_id) references public.mb_occurrences(user_id, id) on delete cascade
);

alter table public.mb_ai_diagnosis_acceptances enable row level security;
revoke all on public.mb_ai_diagnosis_acceptances from public, anon, authenticated, service_role;
grant select on public.mb_ai_diagnosis_acceptances to authenticated;
create policy mb_ai_acceptance_owner_read on public.mb_ai_diagnosis_acceptances
  for select to authenticated using (user_id = (select auth.uid()));

create function public.mb_ai_context(p_record uuid, p_occurrence uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'revision', r.revision,
    'question', jsonb_build_object('capture', r.captured_text, 'description', r.question_md, 'source', r.question_source),
    'attempt', r.original_work_md, 'solution', r.corrected_solution_md,
    'occurrence', case when o.id is not null then jsonb_build_object('id', o.id, 'revision', o.revision,
      'wrong_step', o.wrong_step, 'evidence', o.evidence, 'category', o.category, 'cause', o.cause,
      'correction', o.correction, 'rule_trigger', o.rule_trigger, 'rule_action', o.rule_action,
      'rule_verification', o.rule_verification) end,
    'files', a.files,
    'attachment_version', encode(sha256(convert_to(a.files::text, 'UTF8')), 'hex'))
  from public.mb_records r
  left join public.mb_occurrences o on (o.user_id, o.record_id, o.id) = (r.user_id, r.id, p_occurrence)
    and o.voided_at is null
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'role', f.attachment_role, 'name', f.original_filename,
      'size', f.expected_bytes, 'type', f.media_type) order by f.attachment_position, f.id), '[]') as files
    from public.mb_files f where (f.user_id, f.record_id) = (r.user_id, r.id)
      and f.purpose = 'record_image' and f.state = 'ready'
      and f.attachment_role in ('question', 'attempt', 'solution')
  ) a
  where r.id = p_record and r.user_id = (select auth.uid()) and r.published_at is not null
    and (p_occurrence is null or o.id is not null)
$$;

-- Only the Edge Function can call this entry point after authenticating the
-- caller and verifying the analysis ticket. The ordinary writer still checks
-- the target and performs the diagnosis update under the same owner lock.
create function public.mb_apply_ai_diagnosis(p_owner uuid, p_ticket jsonb, p_fields jsonb)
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
    values (p_owner, approval_id, occurrence_id, 'openai', p_ticket->>'model', fields_hash, (p_ticket->>'generated_at')::timestamptz);
  return result;
end
$$;

revoke all on function public.mb_ai_context(uuid, uuid), public.mb_apply_ai_diagnosis(uuid, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_ai_context(uuid, uuid) to authenticated;
grant execute on function public.mb_apply_ai_diagnosis(uuid, jsonb, jsonb) to service_role;

-- The migration role owns the confirmation function. It may be a
-- non-superuser and needs explicit access to the writer-owned command.
grant mb_record_writer to current_user;
grant execute on function
  mb_private.write_occurrence(uuid, integer, uuid, integer, uuid, text, jsonb, jsonb, uuid, text, text) to current_user;
revoke mb_record_writer from current_user;

notify pgrst, 'reload schema';
commit;
