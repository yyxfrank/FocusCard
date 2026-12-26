begin;

alter table public.mb_review_attempts add column material jsonb;
create index mb_review_retention on public.mb_review_attempts (user_id, target_id, submitted_at desc)
  where kind = 'pattern' and mode = 'scheduled' and result->>'mastery' = 'retained'
    and result->>'mastery_before' is distinct from 'retained';

create table public.mb_review_reassessments (
  user_id uuid not null references auth.users(id) on delete cascade,
  occurrence_id uuid not null,
  pattern_id uuid not null,
  created_at timestamptz not null,
  observed_at timestamptz not null,
  retained_at timestamptz not null,
  record_id uuid not null,
  interval_days integer not null,
  ease_factor double precision not null,
  applied_at timestamptz not null,
  due_at_before timestamptz not null,
  due_at timestamptz not null,
  primary key (user_id, occurrence_id),
  foreign key (user_id, occurrence_id) references public.mb_occurrences(user_id, id) on delete cascade,
  foreign key (user_id, pattern_id) references public.mb_patterns(user_id, id) on delete cascade,
  foreign key (user_id, record_id) references public.mb_records(user_id, id) on delete cascade,
  check (retained_at < observed_at and observed_at <= created_at and due_at <= due_at_before)
);

create index mb_review_reassessments_pattern on public.mb_review_reassessments
  (user_id, pattern_id, created_at desc, occurrence_id desc);
alter table public.mb_review_reassessments enable row level security;
revoke all on public.mb_review_reassessments from public, anon, authenticated, service_role;

create function mb_private.snapshot_review_material() returns trigger
language plpgsql set search_path = '' as $$
declare
  example public.mb_occurrences;
  item public.mb_records;
  pattern public.mb_patterns;
begin
  -- A Pattern review holds the Pattern lock. Also lock its example Record so
  -- a concurrent draft edit cannot change the saved material after validation.
  select o.* into example from public.mb_occurrences o
    where o.user_id = new.user_id and o.id = (new.input->>'example_id')::uuid for share;
  select r.* into item from public.mb_records r
    where r.user_id = new.user_id and r.id = example.record_id for share;
  if example.revision is distinct from (new.input->>'example_revision')::integer
    or item.revision is distinct from (new.input->>'example_record_revision')::integer then
    raise exception 'Review material changed. Reload the review queue.' using errcode = '40001';
  end if;
  if new.kind = 'pattern' then
    select p.* into pattern from public.mb_patterns p where p.user_id = new.user_id and p.id = new.target_id;
  end if;

  new.material := jsonb_strip_nulls(jsonb_build_object(
    'pattern_title', pattern.title, 'shared_cause', pattern.shared_cause, 'rule', pattern.rule,
    'record_id', item.id, 'question_source', item.question_source, 'question_md', item.question_md,
    'captured_text', item.captured_text, 'corrected_solution_md', item.corrected_solution_md,
    'diagnosis', jsonb_build_object('wrong_step', example.wrong_step, 'category', example.category,
      'evidence', example.evidence, 'cause', example.cause, 'correction', example.correction,
      'rule_trigger', example.rule_trigger, 'rule_action', example.rule_action, 'rule_verification', example.rule_verification),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('title', d.title, 'page', s.page,
      'question', s.question, 'note', s.note) order by d.title, s.page, s.question, s.note)
      from public.mb_occurrence_sources s join public.mb_documents d on (d.user_id, d.id) = (s.user_id, s.document_id)
      where s.user_id = new.user_id and s.occurrence_id = example.id), '[]'::jsonb),
    'images', coalesce((select jsonb_agg(jsonb_build_object('name', f.original_filename, 'role', f.attachment_role)
      order by f.attachment_position, f.id) from public.mb_files f
      where f.user_id = new.user_id and f.record_id = item.id and f.state = 'ready'
        and f.purpose = 'record_image'), '[]'::jsonb)));
  return new;
end $$;

create trigger mb_snapshot_review_material before insert on public.mb_review_attempts
  for each row execute function mb_private.snapshot_review_material();

grant update (observed_at) on public.mb_occurrences to mb_record_writer;

-- Migration 012 assigned this SECURITY DEFINER function to mb_record_writer.
-- Inherit its ownership rights only for the replacement.
grant mb_record_writer to current_user;

create or replace function mb_private.write_occurrence(p_record_id uuid, p_record_revision integer, p_occurrence_id uuid, p_occurrence_revision integer,
  p_request_id uuid, p_action text, p_fields jsonb, p_sources jsonb, p_pattern_id uuid, p_pattern_title text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_records;
  occurrence public.mb_occurrences;
  receipt public.mb_occurrence_history;
  diagnosis public.mb_occurrences;
  observation_time timestamptz;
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
        'rule_trigger','rule_action','rule_verification','observed_at') or jsonb_typeof(f.value) not in ('string','null')
    ) then raise exception 'Invalid diagnosis or citations' using errcode = '22023'; end if;
    if exists (
      select 1 from jsonb_to_recordset(p_sources) s(document_id uuid)
      where not exists (
        select 1 from public.mb_documents d join public.mb_files f on (f.user_id, f.id) = (d.user_id, d.file_id)
        where d.user_id = owner_id and d.id = s.document_id and f.state = 'ready'
      )
    ) then raise exception 'Citation document is unavailable' using errcode = 'P0002'; end if;
    -- Backwards-compatible input: a missing key preserves the stored draft
    -- date. Explicit null uses the record's observation or capture time.
    if p_fields ? 'observed_at' then
      if p_action not in ('draft', 'confirm') then
        raise exception 'Only an unconfirmed mistake can change its observation time' using errcode = '22023';
      end if;
      observation_time := coalesce((p_fields->>'observed_at')::timestamptz, item.observed_at, item.captured_at);
      if not isfinite(observation_time) or observation_time > clock_timestamp() then
        raise exception 'Enter an observation time that has already occurred' using errcode = '22023';
      end if;
    else
      observation_time := coalesce(occurrence.observed_at, item.observed_at, item.captured_at);
    end if;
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
    values (p_occurrence_id, owner_id, item.id, observation_time, diagnosis.wrong_step,
      diagnosis.evidence, diagnosis.category, diagnosis.cause, diagnosis.correction, diagnosis.rule_trigger,
      diagnosis.rule_action, diagnosis.rule_verification, primary_pattern, case when p_action = 'confirm' then now() end)
    returning * into occurrence;
  else
    update public.mb_occurrences o set observed_at = observation_time,
      wrong_step = diagnosis.wrong_step, evidence = diagnosis.evidence,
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

revoke mb_record_writer from current_user;

create function mb_private.reassess_pattern_after_confirmation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  schedule public.mb_review_targets;
  retained_at timestamptz;
  event_time timestamptz;
begin
  if new.confirmed_at is null or new.voided_at is not null or new.membership_voided_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.confirmed_at is not null then return new; end if;

  -- Confirmation already holds the owner lock and the primary Pattern row.
  select s.* into schedule from public.mb_review_targets s where s.user_id = new.user_id
    and s.kind = 'pattern' and s.target_id = new.pattern_id and s.mastery = 'retained'
    and s.paused_remaining is null for update;
  if not found then return new; end if;

  select a.submitted_at into retained_at from public.mb_review_attempts a where a.user_id = new.user_id
    and a.kind = 'pattern' and a.target_id = new.pattern_id and a.mode = 'scheduled'
    and a.result->>'mastery' = 'retained' and a.result->>'mastery_before' is distinct from 'retained'
    order by a.submitted_at desc limit 1;
  event_time := clock_timestamp();
  if retained_at is null or new.observed_at <= retained_at or new.observed_at > event_time then return new; end if;

  insert into public.mb_review_reassessments (user_id, occurrence_id, pattern_id, record_id,
    observed_at, retained_at, created_at, interval_days, ease_factor, applied_at, due_at_before, due_at)
  values (new.user_id, new.id, new.pattern_id, new.record_id, new.observed_at, retained_at, event_time,
    schedule.interval_days, schedule.ease_factor, schedule.applied_at, schedule.due_at, least(schedule.due_at, event_time))
  on conflict (user_id, occurrence_id) do nothing;
  if found then
    update public.mb_review_targets s set due_at = least(s.due_at, event_time), revision = s.revision + 1
    where s.user_id = new.user_id and s.kind = 'pattern' and s.target_id = new.pattern_id;
  end if;
  return new;
end $$;

create trigger mb_review_reassess_after_confirmation
  after insert or update of confirmed_at on public.mb_occurrences
  for each row execute function mb_private.reassess_pattern_after_confirmation();

create function mb_private.review_reassessment_pending(p_owner uuid, p_pattern uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((select e.created_at from public.mb_review_reassessments e
    where e.user_id = p_owner and e.pattern_id = p_pattern order by e.created_at desc limit 1) >
    coalesce((select a.submitted_at from public.mb_review_attempts a
      where a.user_id = p_owner and a.kind = 'pattern' and a.target_id = p_pattern and a.mode = 'scheduled'
      order by a.submitted_at desc limit 1), '-infinity'::timestamptz), false)
$$;

create or replace view mb_private.reviewable_targets as
  select p.user_id, 'pattern'::text as kind, p.id as target_id, p.revision as content_revision,
    null::integer as record_revision, null::uuid as course_id, p.created_at as initial_due,
    mb_private.review_reassessment_pending(p.user_id, p.id) as reassessment_pending
  from public.mb_patterns p
  where p.retired_at is null and exists (
    select 1 from public.mb_occurrences o
    where o.user_id = p.user_id and o.pattern_id = p.id and o.confirmed_at is not null
      and o.voided_at is null and o.membership_voided_at is null
  )
  union all
  select o.user_id, 'occurrence', o.id, o.revision, r.revision, r.course_id, o.confirmed_at, false
  from public.mb_occurrences o
  join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
  join public.mb_courses c on (c.user_id, c.id, c.year_id) = (r.user_id, r.course_id, r.academic_year_id)
  join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
  where o.confirmed_at is not null and o.voided_at is null and r.published_at is not null
    and r.archived_at is null and c.archived_at is null and y.archived_at is null;

create function public.mb_review_history(p_kind text, p_target uuid, p_before_at timestamptz default null,
  p_before_type text default null, p_before_id uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with caller as (select auth.uid() as id), entries as (
    select a.request_id as id, 'attempt'::text as type, a.submitted_at as at,
      jsonb_build_object('mode', a.mode, 'rating', a.rating, 'attempt_no', a.attempt_no,
        'input', a.input, 'schedule', a.result, 'material', a.material) as detail
    from public.mb_review_attempts a join caller c on a.user_id = c.id
    where a.kind = p_kind and a.target_id = p_target
      and (p_before_at is null or (a.submitted_at, 'attempt'::text, a.request_id) < (p_before_at, p_before_type, p_before_id))
    union all
    select e.occurrence_id, 'reassessment', e.created_at, to_jsonb(e) - 'user_id' - 'pattern_id' - 'created_at'
    from public.mb_review_reassessments e join caller c on e.user_id = c.id
    where p_kind = 'pattern' and e.pattern_id = p_target
      and (p_before_at is null or (e.created_at, 'reassessment'::text, e.occurrence_id) < (p_before_at, p_before_type, p_before_id))
  ), page as (
    select * from entries order by at desc, type desc, id desc limit 21
  )
  select jsonb_build_object('entries', coalesce((select jsonb_agg(to_jsonb(i) order by i.at desc, i.type desc, i.id desc)
      from (select * from page order by at desc, type desc, id desc limit 20) i), '[]'::jsonb),
    'has_more', (select count(*) > 20 from page),
    'reassessment_pending', p_kind = 'pattern' and mb_private.review_reassessment_pending((select id from caller), p_target))
$$;

revoke all on function mb_private.snapshot_review_material(), mb_private.reassess_pattern_after_confirmation(),
  mb_private.review_reassessment_pending(uuid, uuid), public.mb_review_history(text, uuid, timestamptz, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_review_history(text, uuid, timestamptz, text, uuid) to authenticated;

commit;
