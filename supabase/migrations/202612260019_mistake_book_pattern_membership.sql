begin;

alter table public.mb_occurrences add column membership_voided_at timestamptz;
alter table public.mb_occurrences add constraint mb_occurrences_membership_check check (
  membership_voided_at is null or (confirmed_at is not null and pattern_id is not null)
);
grant update (membership_voided_at) on public.mb_occurrences to mb_record_writer;

create table public.mb_pattern_membership_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  occurrence_id uuid not null,
  action text not null check (action in ('reassign', 'void')),
  previous_pattern_id uuid not null,
  new_pattern_id uuid,
  created_at timestamptz not null default now(),
  foreign key (user_id, occurrence_id) references public.mb_occurrences (user_id, id) on delete cascade,
  foreign key (user_id, previous_pattern_id) references public.mb_patterns (user_id, id),
  foreign key (user_id, new_pattern_id) references public.mb_patterns (user_id, id),
  check (
    (action = 'reassign' and new_pattern_id is not null)
    or (action = 'void' and new_pattern_id is null)
  )
);
create index mb_pattern_membership_history_occurrence
  on public.mb_pattern_membership_history (user_id, occurrence_id, created_at, id);

alter table public.mb_pattern_membership_history enable row level security;
revoke all on public.mb_pattern_membership_history from public, anon, authenticated, service_role;
grant select on public.mb_pattern_membership_history to authenticated;
grant select, insert on public.mb_pattern_membership_history to mb_record_writer;
create policy mb_pattern_membership_history_owner_read on public.mb_pattern_membership_history
  for select to authenticated using (user_id = (select auth.uid()));
create policy mb_pattern_membership_history_owner_write on public.mb_pattern_membership_history
  for all to mb_record_writer using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function mb_private.reassign_occurrence_pattern(
  p_occurrence_id uuid, p_expected_revision integer, p_pattern_id uuid
) returns public.mb_occurrences language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  occurrence public.mb_occurrences;
  target public.mb_patterns;
  previous_pattern uuid;
begin
  if p_occurrence_id is null or p_expected_revision is null or p_pattern_id is null then
    raise exception 'Occurrence, revision and Pattern are required' using errcode = '22023';
  end if;
  select o.* into occurrence from public.mb_occurrences o
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    where o.user_id = owner_id and o.id = p_occurrence_id and r.published_at is not null
    for update of o;
  if not found then raise exception 'Occurrence unavailable' using errcode = 'P0002'; end if;
  if occurrence.revision is distinct from p_expected_revision then
    raise exception 'Occurrence revision conflict';
  end if;
  if occurrence.confirmed_at is null or occurrence.voided_at is not null then
    raise exception 'Only confirmed mistake instances can change Pattern membership' using errcode = '22023';
  end if;
  if occurrence.membership_voided_at is null and occurrence.pattern_id = p_pattern_id then
    raise exception 'Choose a different Pattern' using errcode = '22023';
  end if;
  select p.* into target from public.mb_patterns p
    where p.user_id = owner_id and p.id = p_pattern_id and p.retired_at is null for share;
  if not found then
    raise exception 'Primary Pattern is unavailable or retired' using errcode = 'P0002';
  end if;
  previous_pattern := occurrence.pattern_id;
  update public.mb_occurrences o set pattern_id = p_pattern_id, membership_voided_at = null
    where o.user_id = owner_id and o.id = occurrence.id returning * into occurrence;
  insert into public.mb_pattern_membership_history
    (user_id, occurrence_id, action, previous_pattern_id, new_pattern_id)
    values (owner_id, occurrence.id, 'reassign', previous_pattern, p_pattern_id);
  return occurrence;
end $$;

create function mb_private.void_occurrence_pattern(
  p_occurrence_id uuid, p_expected_revision integer
) returns public.mb_occurrences language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  occurrence public.mb_occurrences;
begin
  if p_occurrence_id is null or p_expected_revision is null then
    raise exception 'Occurrence and revision are required' using errcode = '22023';
  end if;
  select o.* into occurrence from public.mb_occurrences o
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    where o.user_id = owner_id and o.id = p_occurrence_id and r.published_at is not null
    for update of o;
  if not found then raise exception 'Occurrence unavailable' using errcode = 'P0002'; end if;
  if occurrence.revision is distinct from p_expected_revision then
    raise exception 'Occurrence revision conflict';
  end if;
  if occurrence.confirmed_at is null or occurrence.voided_at is not null then
    raise exception 'Only confirmed mistake instances can change Pattern membership' using errcode = '22023';
  end if;
  if occurrence.membership_voided_at is not null then return occurrence; end if;
  update public.mb_occurrences o set membership_voided_at = now()
    where o.user_id = owner_id and o.id = occurrence.id returning * into occurrence;
  insert into public.mb_pattern_membership_history
    (user_id, occurrence_id, action, previous_pattern_id, new_pattern_id)
    values (owner_id, occurrence.id, 'void', occurrence.pattern_id, null);
  return occurrence;
end $$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.reassign_occurrence_pattern(uuid, integer, uuid) owner to mb_record_writer;
alter function mb_private.void_occurrence_pattern(uuid, integer) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create function public.mb_reassign_occurrence_pattern(
  p_occurrence_id uuid, p_expected_revision integer, p_pattern_id uuid
) returns public.mb_occurrences language sql security invoker set search_path = '' as $$
  select mb_private.reassign_occurrence_pattern(p_occurrence_id, p_expected_revision, p_pattern_id)
$$;

create function public.mb_void_occurrence_pattern(p_occurrence_id uuid, p_expected_revision integer)
returns public.mb_occurrences language sql security invoker set search_path = '' as $$
  select mb_private.void_occurrence_pattern(p_occurrence_id, p_expected_revision)
$$;

revoke all on function
  mb_private.reassign_occurrence_pattern(uuid, integer, uuid),
  public.mb_reassign_occurrence_pattern(uuid, integer, uuid),
  mb_private.void_occurrence_pattern(uuid, integer),
  public.mb_void_occurrence_pattern(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.reassign_occurrence_pattern(uuid, integer, uuid),
  public.mb_reassign_occurrence_pattern(uuid, integer, uuid),
  mb_private.void_occurrence_pattern(uuid, integer),
  public.mb_void_occurrence_pattern(uuid, integer)
  to authenticated;

create or replace function public.mb_pattern_catalog()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owned_patterns as materialized (
    select id, title, shared_cause, rule, retired_at, revision
    from public.mb_patterns where user_id = (select auth.uid())
  ), direct_counts as materialized (
    select o.pattern_id, count(*) as total
    from public.mb_occurrences o
    where o.user_id = (select auth.uid()) and o.confirmed_at is not null and o.voided_at is null
      and o.membership_voided_at is null
    group by o.pattern_id
  )
  select jsonb_build_object(
    'patterns', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object('direct_count', coalesce(d.total, 0))
        order by lower(p.title), p.id)
      from owned_patterns p left join direct_counts d on d.pattern_id = p.id
    ), '[]'::jsonb),
    'years', coalesce((
      select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name, 'archived_at', y.archived_at)
        order by lower(y.name), y.id)
      from public.mb_years y where y.user_id = (select auth.uid())
    ), '[]'::jsonb),
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'year_id', c.year_id, 'name', c.name, 'year', y.name)
        order by lower(y.name), lower(c.name), c.id)
      from public.mb_courses c join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
      where c.user_id = (select auth.uid())
    ), '[]'::jsonb)
  )
$$;

create or replace function public.mb_search_pattern_evidence(
  p_pattern uuid, p_filters jsonb, p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with base as materialized (
    select o.user_id, o.id, o.record_id, o.pattern_id, o.observed_at,
      p.title as pattern_title, y.name as year, c.name as course,
      r.academic_year_id, r.course_id, r.captured_text, r.image_capture_number, r.question_source,
      r.question_md, r.corrected_solution_md, r.note, r.source_text, r.kind, r.tags, r.archived_at,
      o.wrong_step, o.evidence, o.category, o.cause, o.correction,
      o.rule_trigger, o.rule_action, o.rule_verification
    from public.mb_occurrences o
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    join public.mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id)
    left join public.mb_courses c on (c.user_id, c.id) = (r.user_id, r.course_id)
    left join public.mb_years y on (y.user_id, y.id) = (r.user_id, r.academic_year_id)
    where o.user_id = (select auth.uid()) and o.confirmed_at is not null and o.voided_at is null
      and o.membership_voided_at is null
      and (p_pattern is null or o.pattern_id = p_pattern)
      and r.published_at is not null
  ), filters as (
    select nullif(p_filters->>'text', '') as term, (p_filters->>'from')::timestamptz as date_from,
      (p_filters->>'until')::timestamptz as date_until, (p_filters->>'year')::uuid as year,
      (p_filters->>'course')::uuid as course, p_filters->>'category' as category,
      p_filters->>'kind' as kind,
      array(select jsonb_array_elements_text(coalesce(p_filters->'tags', '[]'::jsonb))) as tags
  ), matches as materialized (
    select b.user_id, b.id, b.record_id, b.pattern_id, b.observed_at
    from base b cross join filters f
    where (f.date_from is null or b.observed_at >= f.date_from)
      and (f.date_until is null or b.observed_at < f.date_until)
      and (f.year is null or b.academic_year_id = f.year)
      and (f.course is null or b.course_id = f.course)
      and (f.category is null or b.category = f.category)
      and (f.kind is null or b.kind = f.kind)
      and (cardinality(f.tags) = 0 or b.tags && f.tags)
      and (f.term is null or exists (
        select 1 from unnest(array[b.captured_text, b.question_source, b.question_md, b.corrected_solution_md,
          b.note, b.source_text, b.kind, b.pattern_title, b.course, b.year, b.wrong_step,
          replace(b.category, '_', ' '), b.evidence, b.cause, b.correction, b.rule_trigger,
          b.rule_action, b.rule_verification] || b.tags) value
        where strpos(lower(value), lower(f.term)) > 0
      ))
  ), next_page as (
    select * from matches
    where p_before is null or (observed_at, id) < (p_before, p_before_id)
    order by observed_at desc, id desc limit 51
  ), visible_rows as (
    select * from next_page order by observed_at desc, id desc limit 50
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'user_id', b.user_id, 'record_id', b.record_id, 'pattern_id', b.pattern_id,
        'observed_at', b.observed_at, 'pattern_title', b.pattern_title, 'year', b.year, 'course', b.course,
        'captured_text', b.captured_text, 'image_capture_number', b.image_capture_number,
        'question_source', b.question_source, 'kind', b.kind, 'archived_at', b.archived_at,
        'wrong_step', b.wrong_step, 'evidence', b.evidence, 'category', b.category,
        'cause', b.cause, 'correction', b.correction, 'rule_trigger', b.rule_trigger,
        'rule_action', b.rule_action, 'rule_verification', b.rule_verification
      ) order by b.observed_at desc, b.id desc)
      from visible_rows v join base b on (b.user_id, b.id) = (v.user_id, v.id)
    ), '[]'::jsonb),
    'count', (select count(*) from matches),
    'total', (select count(*) from base),
    'hasMore', (select count(*) > 50 from next_page)
  )
$$;

create or replace function public.mb_record_diagnosis(p_record uuid)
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
            and h.action <> 'draft'), '[]'),
        'membership_history', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'action', m.action,
          'previous_pattern_id', m.previous_pattern_id, 'previous_pattern_title', prev.title,
          'new_pattern_id', m.new_pattern_id, 'new_pattern_title', np.title, 'created_at', m.created_at)
          order by m.created_at, m.id)
          from public.mb_pattern_membership_history m
          left join public.mb_patterns prev on (prev.user_id, prev.id) = (m.user_id, m.previous_pattern_id)
          left join public.mb_patterns np on (np.user_id, np.id) = (m.user_id, m.new_pattern_id)
          where (m.user_id, m.occurrence_id) = (o.user_id, o.id)), '[]')
      ) order by o.created_at, o.id)
      from public.mb_occurrences o where o.user_id = (select auth.uid()) and o.record_id = p_record
    ), '[]'),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title,
          'retired_at', p.retired_at) order by lower(p.title), p.id)
      from public.mb_patterns p where p.user_id = (select auth.uid())), '[]')
  )
$$;

create or replace function public.mb_search_knowledge_gap(
  p_tag text, p_filters jsonb, p_before timestamptz, p_before_id uuid
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_tag text := nullif(lower(mb_private.trim_whitespace(p_tag)), '');
  v_term text;
  v_from timestamptz;
  v_until timestamptz;
  v_year uuid;
  v_course uuid;
  v_kind text;
  v_category text;
  v_filter_tag text;
  result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to use Mistake Book' using errcode = '28000';
  end if;
  if v_tag is null or char_length(v_tag) > 300 then
    raise exception 'A Knowledge Gap tag is required' using errcode = '22023';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'Invalid page cursor' using errcode = '22023';
  end if;
  if jsonb_typeof(f) <> 'object' then
    raise exception 'Invalid Knowledge Gap filters' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_object_keys(f) key
    where key not in ('text', 'from', 'until', 'year', 'course', 'kind', 'category', 'tag')
  ) then
    raise exception 'Invalid Knowledge Gap filters' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(f) entry where jsonb_typeof(entry.value) not in ('string', 'null')
  ) then
    raise exception 'Invalid Knowledge Gap filters' using errcode = '22023';
  end if;
  begin
    v_from := nullif(mb_private.trim_whitespace(f->>'from'), '')::timestamptz;
    v_until := nullif(mb_private.trim_whitespace(f->>'until'), '')::timestamptz;
  exception when invalid_datetime_format or datetime_field_overflow then
    raise exception 'Invalid date filter' using errcode = '22023';
  end;
  begin
    v_year := nullif(mb_private.trim_whitespace(f->>'year'), '')::uuid;
    v_course := nullif(mb_private.trim_whitespace(f->>'course'), '')::uuid;
  exception when invalid_text_representation then
    raise exception 'Invalid academic context filter' using errcode = '22023';
  end;
  if v_from is not null and v_until is not null and v_from > v_until then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  v_term := nullif(lower(mb_private.trim_whitespace(f->>'text')), '');
  if char_length(v_term) > 300 then
    raise exception 'Search text is too long' using errcode = '22023';
  end if;
  v_kind := nullif(mb_private.trim_whitespace(f->>'kind'), '');
  if v_kind is not null and v_kind not in ('problem', 'concept') then
    raise exception 'Invalid record type filter' using errcode = '22023';
  end if;
  v_category := nullif(mb_private.trim_whitespace(f->>'category'), '');
  if v_category is not null and v_category not in (
    'knowledge_gap', 'misunderstanding', 'retrieval_failure',
    'condition_omission', 'reasoning_error', 'execution_error'
  ) then
    raise exception 'Invalid error category filter' using errcode = '22023';
  end if;
  v_filter_tag := nullif(lower(mb_private.trim_whitespace(f->>'tag')), '');
  if v_filter_tag is not null and v_filter_tag <> v_tag then
    raise exception 'Tag filter must match the Knowledge Gap' using errcode = '22023';
  end if;

  with params as (
    select v_term as term, v_from as date_from, v_until as date_until,
      v_year as year_id, v_course as course_id, v_kind as kind,
      v_category as category, v_tag as tag
  ), eligible_records as materialized (
    select r.id, r.user_id, r.captured_text, r.question_source, r.question_md,
      r.corrected_solution_md, r.note, r.source_text, r.kind, r.workflow,
      r.captured_at, r.archived_at, r.academic_year_id, y.name as year,
      r.course_id, c.name as course, r.tags, r.image_capture_number
    from public.mb_records r
    left join public.mb_years y on (y.user_id, y.id) = (r.user_id, r.academic_year_id)
    left join public.mb_courses c on (c.user_id, c.id) = (r.user_id, r.course_id)
    where r.user_id = (select auth.uid())
      and r.published_at is not null
      and (
        not exists (
          select 1 from public.mb_occurrences o
          where o.user_id = r.user_id and o.record_id = r.id and o.voided_at is not null
        )
        or exists (
          select 1 from public.mb_occurrences o
          where o.user_id = r.user_id and o.record_id = r.id and o.voided_at is null
        )
      )
  ), matching_records as materialized (
    select er.*
    from eligible_records er cross join params p
    where exists (
        select 1 from unnest(er.tags) as t(tag)
        where lower(mb_private.trim_whitespace(t.tag)) = p.tag
      )
      and (p.year_id is null or er.academic_year_id = p.year_id)
      and (p.course_id is null or er.course_id = p.course_id)
      and (p.kind is null or er.kind = p.kind)
      and (p.date_from is null or er.captured_at >= p.date_from)
      and (p.date_until is null or er.captured_at < p.date_until)
      and (p.category is null or exists (
        select 1 from public.mb_occurrences o
        where o.user_id = er.user_id and o.record_id = er.id
          and o.voided_at is null and o.category = p.category
      ))
      and (p.term is null or exists (
        select 1 from unnest(array[er.captured_text, er.note, er.question_source, er.question_md,
          er.corrected_solution_md, er.source_text, er.kind, er.year, er.course] || er.tags) value
        where strpos(lower(coalesce(value, '')), p.term) > 0
      ) or exists (
        select 1 from public.mb_occurrences o
        where o.user_id = er.user_id and o.record_id = er.id and o.voided_at is null
          and exists (
            select 1 from unnest(array[o.wrong_step, o.evidence, replace(o.category, '_', ' '),
              o.cause, o.correction, o.rule_trigger, o.rule_action, o.rule_verification]) value
            where strpos(lower(coalesce(value, '')), p.term) > 0
          )
      ))
  ), next_page as (
    select mr.* from matching_records mr
    where p_before is null or (mr.captured_at, mr.id) < (p_before, p_before_id)
    order by mr.captured_at desc, mr.id desc limit 51
  ), visible_records as (
    select * from next_page order by captured_at desc, id desc limit 50
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', vr.id, 'user_id', vr.user_id, 'captured_text', vr.captured_text,
        'question_source', vr.question_source, 'question_md', vr.question_md,
        'corrected_solution_md', vr.corrected_solution_md, 'note', vr.note,
        'source_text', vr.source_text, 'kind', vr.kind, 'workflow', vr.workflow,
        'captured_at', vr.captured_at, 'archived_at', vr.archived_at,
        'academic_year_id', vr.academic_year_id, 'year', vr.year,
        'course_id', vr.course_id, 'course', vr.course, 'tags', to_jsonb(vr.tags),
        'image_capture_number', vr.image_capture_number,
        'occurrences', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', o.id, 'wrong_step', o.wrong_step, 'evidence', o.evidence,
            'category', o.category, 'cause', o.cause, 'correction', o.correction,
            'rule_trigger', o.rule_trigger, 'rule_action', o.rule_action,
            'rule_verification', o.rule_verification, 'pattern_id', o.pattern_id,
            'pattern_title', p.title, 'confirmed_at', o.confirmed_at,
            'observed_at', o.observed_at,
            'matches_filter', (
              (pv.category is not null and o.category = pv.category)
              or (pv.term is not null and exists (
                select 1 from unnest(array[
                  vr.captured_text, vr.note, vr.question_source, vr.question_md, vr.corrected_solution_md,
                  vr.source_text, vr.kind, vr.year, vr.course,
                  o.wrong_step, o.evidence, replace(o.category, '_', ' '), o.cause, o.correction,
                  o.rule_trigger, o.rule_action, o.rule_verification
                ] || vr.tags) value
                where strpos(lower(coalesce(value, '')), pv.term) > 0
              ))
            )
          ) order by o.observed_at, o.created_at, o.id)
          from public.mb_occurrences o
          left join public.mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id) and o.membership_voided_at is null
          where o.user_id = vr.user_id and o.record_id = vr.id and o.voided_at is null
        ), '[]'::jsonb)
      ) order by vr.captured_at desc, vr.id desc)
      from visible_records vr cross join params pv
    ), '[]'::jsonb),
    'count', (select count(*)::integer from matching_records),
    'hasMore', (select count(*) > 50 from next_page)
  ) into result;
  return result;
end $$;

notify pgrst, 'reload schema';
commit;
