begin;

-- Repeated Knowledge Gaps: owner-scoped, on-demand aggregation from the
-- existing record-level mb_records.tags array. No duplicated tag storage.

create function public.mb_knowledge_gaps(p_filters jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_term text;
  v_from timestamptz;
  v_until timestamptz;
  v_year uuid;
  v_course uuid;
  v_kind text;
  v_category text;
  v_tag text;
  result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to use Mistake Book' using errcode = '28000';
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
  v_tag := nullif(lower(mb_private.trim_whitespace(f->>'tag')), '');
  if char_length(v_tag) > 300 then
    raise exception 'Tag filter is too long' using errcode = '22023';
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
  ), filtered_records as materialized (
    select er.*
    from eligible_records er cross join params p
    where (p.year_id is null or er.academic_year_id = p.year_id)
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
  ), record_tags as materialized (
    select distinct fr.id, fr.captured_at, fr.year, fr.course,
      lower(mb_private.trim_whitespace(t.tag)) as tag
    from filtered_records fr
    cross join lateral unnest(fr.tags) as t(tag)
    cross join params p
    where lower(mb_private.trim_whitespace(t.tag)) <> ''
      and (p.tag is null or lower(mb_private.trim_whitespace(t.tag)) = p.tag)
  ), gap_rows as (
    select rt.tag,
      count(*)::integer as record_count,
      max(rt.captured_at) as latest_captured_at,
      coalesce(array_agg(distinct rt.year order by rt.year) filter (where rt.year is not null), array[]::text[]) as years,
      coalesce(array_agg(distinct rt.course order by rt.course) filter (where rt.course is not null), array[]::text[]) as courses,
      bool_or(rt.year is null) as has_unassigned_year,
      bool_or(rt.course is null) as has_unassigned_course
    from record_tags rt
    group by rt.tag
  )
  select jsonb_build_object(
    'gaps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'tag', g.tag,
        'record_count', g.record_count,
        'status', case when g.record_count >= 2 then 'repeated' else 'single' end,
        'latest_captured_at', g.latest_captured_at,
        'years', to_jsonb(g.years),
        'courses', to_jsonb(g.courses),
        'has_unassigned_year', g.has_unassigned_year,
        'has_unassigned_course', g.has_unassigned_course
      ) order by g.record_count desc, g.tag)
      from gap_rows g
    ), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(t.tag order by t.tag)
      from (
        select distinct lower(mb_private.trim_whitespace(t.tag)) as tag
        from eligible_records er cross join lateral unnest(er.tags) as t(tag)
        where lower(mb_private.trim_whitespace(t.tag)) <> ''
      ) t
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
  ) into result;
  return result;
end $$;

create function public.mb_search_knowledge_gap(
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
          left join public.mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id)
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

revoke all on function public.mb_knowledge_gaps(jsonb),
  public.mb_search_knowledge_gap(text, jsonb, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_knowledge_gaps(jsonb),
  public.mb_search_knowledge_gap(text, jsonb, timestamptz, uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
