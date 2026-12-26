begin;

alter table public.mb_courses add column exam_date date;

create table public.mb_review_targets (
  user_id uuid not null references auth.users(id) on delete cascade,
  pattern_id uuid,
  occurrence_id uuid,
  kind text generated always as (case when pattern_id is null then 'occurrence' else 'pattern' end) stored,
  target_id uuid generated always as (coalesce(pattern_id, occurrence_id)) stored,
  interval_days integer not null default 0 check (interval_days >= 0),
  ease_factor double precision not null default 2.5 check (ease_factor between 1.3 and 2.5),
  due_at timestamptz not null,
  paused_remaining interval check (paused_remaining >= interval '0'),
  mastery text check (mastery in ('diagnosed', 'understood', 'applied', 'retained')),
  applied_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  primary key (user_id, kind, target_id),
  foreign key (user_id, pattern_id) references public.mb_patterns(user_id, id) on delete cascade,
  foreign key (user_id, occurrence_id) references public.mb_occurrences(user_id, id) on delete cascade,
  check (num_nonnulls(pattern_id, occurrence_id) = 1),
  check ((pattern_id is null) = (mastery is null)),
  check ((applied_at is not null) = coalesce(mastery in ('applied', 'retained'), false))
);

create table public.mb_review_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  session_id uuid not null,
  kind text not null check (kind in ('pattern', 'occurrence')),
  target_id uuid not null,
  attempt_no integer not null check (attempt_no > 0),
  mode text not null check (mode in ('scheduled', 'retry', 'practice')),
  rating text not null check (rating in ('Familiar', 'Unfamiliar', 'Forgotten')),
  submitted_at timestamptz not null,
  input jsonb not null,
  result jsonb not null,
  primary key (user_id, request_id),
  unique (user_id, session_id, kind, target_id, attempt_no),
  check (mode <> 'scheduled' or attempt_no = 1)
);

create index mb_review_attempts_target on public.mb_review_attempts
  (user_id, kind, target_id, submitted_at desc);

alter table public.mb_review_targets enable row level security;
alter table public.mb_review_attempts enable row level security;
revoke all on public.mb_review_targets, public.mb_review_attempts from public, anon, authenticated, service_role;
grant select on public.mb_review_targets, public.mb_review_attempts to authenticated;
create policy mb_review_targets_owner_read on public.mb_review_targets for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_review_attempts_owner_read on public.mb_review_attempts for select to authenticated
  using (user_id = (select auth.uid()));

-- A membership void removes the Pattern association from review evidence.
-- The confirmed Occurrence remains a Subject target in its record's course.
create view mb_private.reviewable_targets as
  select p.user_id, 'pattern'::text as kind, p.id as target_id, p.revision as content_revision,
    null::integer as record_revision, null::uuid as course_id, p.created_at as initial_due
  from public.mb_patterns p
  where p.retired_at is null and exists (
    select 1 from public.mb_occurrences o
    where o.user_id = p.user_id and o.pattern_id = p.id and o.confirmed_at is not null
      and o.voided_at is null and o.membership_voided_at is null
  )
  union all
  select o.user_id, 'occurrence', o.id, o.revision, r.revision, r.course_id, o.confirmed_at
  from public.mb_occurrences o
  join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
  join public.mb_courses c on (c.user_id, c.id, c.year_id) = (r.user_id, r.course_id, r.academic_year_id)
  join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
  where o.confirmed_at is not null and o.voided_at is null and r.published_at is not null
    and r.archived_at is null and c.archived_at is null and y.archived_at is null;

create function public.mb_review_queue(p_kind text, p_course uuid, p_practice boolean,
  p_session uuid, p_text text default '', p_after_due timestamptz default null, p_after_target uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with targets as materialized (
    select t.*, coalesce(s.revision, 0) as schedule_revision,
      coalesce(s.mastery, case when t.kind = 'pattern' then 'diagnosed' end) as mastery,
      coalesce(s.due_at, t.initial_due) as due_at
    from mb_private.reviewable_targets t
    left join public.mb_review_targets s using (user_id, kind, target_id)
    where t.user_id = (select auth.uid()) and t.kind = p_kind
      and t.course_id is not distinct from p_course and s.paused_remaining is null
      and (p_practice or coalesce(s.due_at, t.initial_due) <= statement_timestamp())
  ), prompts as (
    select t.*, p.title, p.shared_cause, p.rule, o.id as example_id, o.revision as example_revision,
      r.revision as example_record_revision, r.id as record_id, r.question_md, r.question_source,
      r.captured_text, r.corrected_solution_md, r.image_capture_number,
      case when o.id is not null then jsonb_build_object('wrong_step', o.wrong_step, 'evidence', o.evidence,
        'category', o.category, 'cause', o.cause, 'correction', o.correction,
        'rule_trigger', o.rule_trigger, 'rule_action', o.rule_action, 'rule_verification', o.rule_verification)
      end as diagnosis
    from targets t
    left join public.mb_patterns p on p.user_id = t.user_id and p.id = t.target_id and t.kind = 'pattern'
    join lateral (
      select e.* from public.mb_occurrences e
      where e.user_id = t.user_id and (case when t.kind = 'pattern'
        then e.pattern_id = t.target_id and e.confirmed_at is not null and e.voided_at is null and e.membership_voided_at is null
        else e.id = t.target_id end)
      order by case when t.kind = 'pattern' then hashtextextended(e.id::text || p_session::text, 0) end, e.id
      limit 1
    ) o on true
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    where coalesce(btrim(p_text), '') = ''
      or strpos(lower(concat_ws(' ', p.title, r.question_md, r.question_source, r.captured_text)), lower(btrim(p_text))) > 0
  ), selected as (
    select * from prompts
    where p_after_due is null or (due_at, target_id) > (p_after_due, p_after_target)
    order by due_at, target_id limit case when p_practice then 51 else 50 end
  )
  select coalesce(jsonb_agg((to_jsonb(item) - 'user_id' - 'initial_due') || jsonb_build_object('sources', coalesce((
    select jsonb_agg(jsonb_build_object('title', d.title, 'page', s.page, 'question', s.question) order by d.title, s.page, s.question)
    from public.mb_occurrence_sources s
    join public.mb_documents d on (d.user_id, d.id) = (s.user_id, s.document_id)
    where s.user_id = item.user_id and s.occurrence_id = item.example_id
  ), '[]'::jsonb)) order by item.due_at, item.target_id), '[]'::jsonb)
  from selected item
$$;

-- Called with the verified user ID by the Edge Function. Keep computation in
-- the shared JavaScript engine and validate the snapshot again in the write.
create function public.mb_review_rating_state(p_owner uuid, p_kind text, p_target uuid,
  p_session uuid, p_request uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with schedule as (
    select s.interval_days, s.ease_factor, s.revision from public.mb_review_targets s
    where s.user_id = p_owner and s.kind = p_kind and s.target_id = p_target
  )
  select jsonb_build_object('interval_days', coalesce((select s.interval_days from schedule s), 0),
    'ease_factor', coalesce((select s.ease_factor from schedule s), 2.5),
    'revision', coalesce((select s.revision from schedule s), 0),
    'already_rated', exists (select 1 from public.mb_review_attempts a
      where a.user_id = p_owner and (a.request_id = p_request or (
        a.session_id = p_session and a.kind = p_kind and a.target_id = p_target))))
$$;

create function public.mb_submit_review_rating(p_owner uuid, p_input jsonb,
  p_calculated_revision integer, p_interval_days integer, p_ease_factor double precision) returns jsonb
language plpgsql security definer set search_path = '' as $$
<<submission>>
declare
  request_id uuid := (p_input->>'request_id')::uuid;
  session_id uuid := (p_input->>'session_id')::uuid;
  target_kind text := p_input->>'kind';
  target_id uuid := (p_input->>'target_id')::uuid;
  target_course uuid := (p_input->>'course_id')::uuid;
  example_id uuid := (p_input->>'example_id')::uuid;
  attempt_no integer := (p_input->>'attempt_no')::integer;
  rating text := p_input->>'rating';
  requested_mode text := p_input->>'mode';
  actual_mode text := requested_mode;
  answer text := btrim(p_input->>'answer');
  assessment jsonb := p_input->'assessment';
  previous public.mb_review_attempts;
  schedule public.mb_review_targets;
  target mb_private.reviewable_targets;
  example_revision integer;
  example_record_revision integer;
  reviewed_at timestamptz;
  next_due timestamptz;
  new_mastery text;
  new_applied_at timestamptz;
  transfer_prompt text;
  transfer_reference text;
  result jsonb;
begin
  if p_owner is null or request_id is null or session_id is null or target_id is null or example_id is null
    or target_kind is null or target_kind not in ('pattern', 'occurrence')
    or requested_mode is null or requested_mode not in ('scheduled', 'practice')
    or attempt_no is null or attempt_no < 1 or rating is null or rating not in ('Familiar', 'Unfamiliar', 'Forgotten')
    or answer is null or char_length(answer) not between 1 and 8000 then
    raise exception 'Invalid review rating' using errcode = '22023';
  end if;

  -- Match the existing lock for occurrence mutations and record archives.
  perform pg_advisory_xact_lock(hashtextextended('mb-files/' || p_owner::text, 0));
  select a.* into previous from public.mb_review_attempts a
  where a.user_id = p_owner and a.request_id = submission.request_id;
  if found then
    if previous.input is distinct from p_input then
      raise exception 'Review request was already used with different input' using errcode = '23505';
    end if;
    return previous.result;
  end if;

  -- Lock source rows before the schedule, matching archive trigger order.
  if target_kind = 'pattern' then
    perform 1 from public.mb_patterns p where p.user_id = p_owner and p.id = target_id for update;
  else
    perform 1 from public.mb_records r join public.mb_occurrences o on (o.user_id, o.record_id) = (r.user_id, r.id)
      where o.user_id = p_owner and o.id = target_id for update of r;
  end if;
  select t.* into target from mb_private.reviewable_targets t
  where t.user_id = p_owner and t.kind = target_kind and t.target_id = submission.target_id
    and t.course_id is not distinct from target_course;
  if not found then raise exception 'Review target unavailable' using errcode = 'P0002'; end if;
  select o.revision, r.revision into example_revision, example_record_revision
  from public.mb_occurrences o join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
  where o.user_id = p_owner and o.id = example_id and o.confirmed_at is not null and o.voided_at is null
    and (case when target_kind = 'pattern' then o.pattern_id = target_id and o.membership_voided_at is null
      else o.id = target_id end);
  if not found or target.content_revision is distinct from (p_input->>'content_revision')::integer
    or example_revision is distinct from (p_input->>'example_revision')::integer
    or example_record_revision is distinct from (p_input->>'example_record_revision')::integer then
    raise exception 'Review material changed. Reload the review queue.' using errcode = '40001';
  end if;

  select a.* into previous from public.mb_review_attempts a
  where a.user_id = p_owner and a.session_id = submission.session_id
    and a.kind = target_kind and a.target_id = submission.target_id
  order by a.attempt_no desc limit 1;
  if attempt_no <> coalesce(previous.attempt_no, 0) + 1 or previous.rating = 'Familiar'
    or (previous.input is not null and previous.input->>'mode' <> requested_mode) then
    raise exception 'Review attempt is no longer current' using errcode = '40001';
  end if;
  if requested_mode = 'scheduled' and attempt_no > 1 then actual_mode := 'retry'; end if;

  select s.* into schedule from public.mb_review_targets s
  where s.user_id = p_owner and s.kind = target_kind and s.target_id = submission.target_id for update;
  if schedule.paused_remaining is not null then
    raise exception 'Review target unavailable' using errcode = 'P0002';
  end if;
  next_due := coalesce(schedule.due_at, target.initial_due);
  new_mastery := coalesce(schedule.mastery, case when target_kind = 'pattern' then 'diagnosed' end);
  new_applied_at := schedule.applied_at;
  reviewed_at := clock_timestamp();

  if actual_mode = 'scheduled' then
    if next_due > reviewed_at then raise exception 'Review target is not due' using errcode = '22023'; end if;
    if coalesce(schedule.revision, 0) is distinct from (p_input->>'schedule_revision')::integer
      or coalesce(schedule.revision, 0) is distinct from p_calculated_revision then
      raise exception 'Review schedule changed. Reload the review queue.' using errcode = '40001';
    end if;
    if p_interval_days is null or p_interval_days < 1 or p_ease_factor is null
      or p_ease_factor not between 1.3 and 2.5 then
      raise exception 'Review calculation unavailable' using errcode = '22023';
    end if;

    if target_kind = 'pattern' and rating = 'Forgotten' then
      new_mastery := 'diagnosed';
      new_applied_at := null;
    elsif target_kind = 'pattern' and rating = 'Familiar' and assessment->>'met' = 'true' then
      if coalesce(char_length(btrim(assessment->>'evidence')), 0) not between 1 and 4000 then
        raise exception 'Review evidence is required' using errcode = '22023';
      end if;
      if new_mastery = 'diagnosed' then
        new_mastery := 'understood';
      else
        transfer_prompt := lower(regexp_replace(btrim(assessment->>'prompt'), '\s+', ' ', 'g'));
        transfer_reference := lower(regexp_replace(btrim(assessment->>'reference'), '\s+', ' ', 'g'));
        if coalesce(char_length(transfer_prompt), 0) not between 1 and 8000
          or coalesce(char_length(transfer_reference), 0) not between 1 and 400
          or coalesce(char_length(btrim(assessment->>'expected')), 0) not between 1 and 4000
          or assessment->>'new_question' is distinct from 'true'
          or exists (select 1 from public.mb_review_attempts a
            where a.user_id = p_owner and a.kind = target_kind and a.target_id = submission.target_id
              and (a.input->'assessment'->>'met' = 'true' and a.mode = 'scheduled' and a.rating = 'Familiar')
              and (lower(regexp_replace(btrim(a.input->'assessment'->>'prompt'), '\s+', ' ', 'g')) = transfer_prompt
                or lower(regexp_replace(btrim(a.input->'assessment'->>'reference'), '\s+', ' ', 'g')) = transfer_reference))
          or exists (select 1 from public.mb_occurrences o
            join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
            where o.user_id = p_owner and o.pattern_id = target_id and o.confirmed_at is not null
              and o.voided_at is null and o.membership_voided_at is null
              and (transfer_prompt in (lower(regexp_replace(btrim(r.question_md), '\s+', ' ', 'g')),
                lower(regexp_replace(btrim(r.captured_text), '\s+', ' ', 'g')))
                or transfer_reference = lower(regexp_replace(btrim(r.question_source), '\s+', ' ', 'g')))) then
          raise exception 'Choose a new transfer question and include its source and expected answer' using errcode = '22023';
        end if;
        if new_mastery = 'understood' then
          new_mastery := 'applied';
          new_applied_at := reviewed_at;
        elsif new_mastery = 'applied' then
          new_mastery := 'retained';
        end if;
      end if;
    end if;

    next_due := timezone('UTC', timezone('UTC', reviewed_at) + make_interval(days => p_interval_days));
    insert into public.mb_review_targets as s
      (user_id, pattern_id, occurrence_id, interval_days, ease_factor, due_at, mastery, applied_at)
    values (p_owner, case when target_kind = 'pattern' then target_id end,
      case when target_kind = 'occurrence' then target_id end,
      p_interval_days, p_ease_factor, next_due, new_mastery, new_applied_at)
    on conflict on constraint mb_review_targets_pkey do update set interval_days = excluded.interval_days,
      ease_factor = excluded.ease_factor, due_at = excluded.due_at, mastery = excluded.mastery,
      applied_at = excluded.applied_at, revision = s.revision + 1;
  end if;

  result := jsonb_build_object('mode', actual_mode, 'rating', rating, 'due_at', next_due,
    'mastery_before', coalesce(schedule.mastery, case when target_kind = 'pattern' then 'diagnosed' end),
    'due_at_before', coalesce(schedule.due_at, target.initial_due),
    'interval_days_before', coalesce(schedule.interval_days, 0), 'ease_factor_before', coalesce(schedule.ease_factor, 2.5),
    'mastery', new_mastery, 'interval_days', coalesce(case when actual_mode = 'scheduled' then p_interval_days end, schedule.interval_days, 0),
    'ease_factor', coalesce(case when actual_mode = 'scheduled' then p_ease_factor end, schedule.ease_factor, 2.5));
  insert into public.mb_review_attempts (user_id, request_id, session_id, kind, target_id, attempt_no,
    mode, rating, submitted_at, input, result)
  values (p_owner, request_id, session_id, target_kind, target_id, attempt_no, actual_mode,
    rating, reviewed_at, p_input, result);
  return result;
end $$;

create function mb_private.pause_review_targets() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  archived timestamptz := case when tg_argv[0] = 'pattern' then to_jsonb(new)->>'retired_at' else to_jsonb(new)->>'archived_at' end;
  changed_at timestamptz := statement_timestamp();
begin
  update public.mb_review_targets s set
    due_at = case when archived is null then changed_at + make_interval(secs => extract(epoch from s.paused_remaining))
      else s.due_at end,
    paused_remaining = case when archived is not null then greatest(s.due_at - changed_at, interval '0') end,
    revision = s.revision + 1
  where s.user_id = new.user_id and (s.paused_remaining is null) = (archived is not null)
    and (case when tg_argv[0] = 'pattern' then s.pattern_id = new.id
      else exists (select 1 from public.mb_occurrences o
        where o.user_id = new.user_id and o.record_id = new.id and o.id = s.occurrence_id) end);
  return new;
end $$;

create trigger mb_review_pattern_archive after update of retired_at on public.mb_patterns
  for each row when ((old.retired_at is null) <> (new.retired_at is null))
  execute function mb_private.pause_review_targets('pattern');
create trigger mb_review_record_archive after update of archived_at on public.mb_records
  for each row when ((old.archived_at is null) <> (new.archived_at is null))
  execute function mb_private.pause_review_targets('occurrence');

create function public.mb_set_course_exam_date(p_id uuid, p_revision integer, p_exam_date date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  course public.mb_courses;
begin
  if p_exam_date is not null and not isfinite(p_exam_date) then
    raise exception 'Invalid exam date' using errcode = '22023';
  end if;
  update public.mb_courses c set exam_date = p_exam_date
    where c.user_id = (select auth.uid()) and c.id = p_id and c.revision = p_revision
    returning c.* into course;
  if not found then raise exception 'Course changed or is unavailable' using errcode = '40001'; end if;
  return to_jsonb(course);
end $$;

revoke all on function public.mb_review_queue(text, uuid, boolean, uuid, text, timestamptz, uuid),
  public.mb_review_rating_state(uuid, text, uuid, uuid, uuid),
  public.mb_submit_review_rating(uuid, jsonb, integer, integer, double precision),
  public.mb_set_course_exam_date(uuid, integer, date), mb_private.pause_review_targets()
  from public, anon, authenticated, service_role;
grant execute on function public.mb_review_queue(text, uuid, boolean, uuid, text, timestamptz, uuid),
  public.mb_set_course_exam_date(uuid, integer, date) to authenticated;
grant execute on function public.mb_review_rating_state(uuid, text, uuid, uuid, uuid),
  public.mb_submit_review_rating(uuid, jsonb, integer, integer, double precision) to service_role;

commit;
