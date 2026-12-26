begin;

create function public.mb_pattern_catalog()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owned_patterns as materialized (
    select id, title, scope, subject_id, topic_id, shared_cause, rule, retired_at, revision
    from public.mb_patterns where user_id = (select auth.uid())
  ), direct_counts as materialized (
    select o.pattern_id, count(*) as total
    from public.mb_occurrences o
    where o.user_id = (select auth.uid()) and o.confirmed_at is not null and o.voided_at is null
    group by o.pattern_id
  ), links as materialized (
    select global_pattern_id, domain_pattern_id, explanation from public.mb_pattern_links
    where user_id = (select auth.uid())
  ), linked_counts as (
    select l.global_pattern_id, sum(d.total) as total
    from links l join direct_counts d on d.pattern_id = l.domain_pattern_id
    group by l.global_pattern_id
  )
  select jsonb_build_object(
    'patterns', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object('direct_count', coalesce(d.total, 0),
        'linked_count', coalesce(l.total, 0)) order by lower(p.title), p.id)
      from owned_patterns p left join direct_counts d on d.pattern_id = p.id
      left join linked_counts l on l.global_pattern_id = p.id
    ), '[]'::jsonb),
    'links', coalesce((select jsonb_agg(to_jsonb(l) order by l.global_pattern_id, l.domain_pattern_id) from links l), '[]'::jsonb),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by lower(s.name), s.id)
      from public.mb_subjects s where s.user_id = (select auth.uid())), '[]'::jsonb),
    'topics', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'subject_id', t.subject_id)
        order by lower(t.name), t.id)
      from public.mb_topics t where t.user_id = (select auth.uid())), '[]'::jsonb),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'year', y.name)
        order by lower(y.name), lower(c.name), c.id)
      from public.mb_courses c join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
      where c.user_id = (select auth.uid())), '[]'::jsonb)
  )
$$;

create function public.mb_search_pattern_evidence(
  p_pattern uuid, p_group text, p_filters jsonb, p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with candidates as (
    select o.user_id, o.id, false as linked
    from public.mb_occurrences o
    where o.user_id = (select auth.uid()) and o.confirmed_at is not null and o.voided_at is null
      and p_group in ('all', 'direct') and (p_pattern is null or o.pattern_id = p_pattern)
    union
    select o.user_id, o.id, true
    from public.mb_pattern_links l join public.mb_occurrences o
      on (o.user_id, o.pattern_id) = (l.user_id, l.domain_pattern_id)
    where l.user_id = (select auth.uid()) and l.global_pattern_id = p_pattern
      and p_group in ('all', 'linked') and o.confirmed_at is not null and o.voided_at is null
  ), filters as (
    select nullif(p_filters->>'text', '') as term, (p_filters->>'from')::timestamptz as date_from,
      (p_filters->>'until')::timestamptz as date_until, (p_filters->>'subject')::uuid as subject,
      (p_filters->>'topic')::uuid as topic, (p_filters->>'course')::uuid as course,
      p_filters->>'category' as category, p_filters->>'kind' as kind,
      array(select jsonb_array_elements_text(coalesce(p_filters->'tags', '[]'::jsonb))) as tags
  ), matches as materialized (
    select o.user_id, o.id, o.record_id, o.pattern_id, o.observed_at, m.linked
    from candidates m
    join public.mb_occurrences o on (o.user_id, o.id) = (m.user_id, m.id)
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    join public.mb_patterns p on (p.user_id, p.id) = (o.user_id, o.pattern_id)
    left join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
    left join public.mb_subjects d on (d.user_id, d.id) = (p.user_id, p.subject_id)
    left join public.mb_topics t on (t.user_id, t.id) = (r.user_id, r.topic_id)
    left join public.mb_topics pt on (pt.user_id, pt.id) = (p.user_id, p.topic_id)
    left join public.mb_courses c on (c.user_id, c.id) = (r.user_id, r.course_id)
    cross join filters f
    where r.published_at is not null
      and (f.date_from is null or o.observed_at >= f.date_from)
      and (f.date_until is null or o.observed_at < f.date_until)
      and (((f.subject is null or r.subject_id = f.subject) and (f.topic is null or r.topic_id = f.topic))
        or ((f.subject is null or p.subject_id = f.subject) and (f.topic is null or p.topic_id = f.topic)))
      and (f.course is null or r.course_id = f.course)
      and (f.category is null or o.category = f.category)
      and (f.kind is null or r.kind = f.kind)
      and (cardinality(f.tags) = 0 or r.tags && f.tags)
      and (f.term is null or exists (
        select 1 from unnest(array[r.captured_text, r.question_source, r.question_md, r.corrected_solution_md,
          r.note, r.source_text, r.kind, p.title, s.name, d.name, t.name, pt.name, c.name, o.wrong_step,
          replace(o.category, '_', ' '), o.evidence, o.cause, o.correction, o.rule_trigger,
          o.rule_action, o.rule_verification] || r.tags) value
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
        'id', m.id, 'user_id', m.user_id, 'record_id', m.record_id, 'pattern_id', m.pattern_id,
        'observed_at', m.observed_at, 'linked', m.linked, 'pattern_title', p.title,
        'domain', domain.name, 'record_subject', subject.name, 'course', c.name,
        'captured_text', r.captured_text, 'image_capture_number', r.image_capture_number,
        'question_source', r.question_source, 'kind', r.kind, 'archived_at', r.archived_at,
        'wrong_step', o.wrong_step, 'evidence', o.evidence, 'category', o.category,
        'cause', o.cause, 'correction', o.correction, 'rule_trigger', o.rule_trigger,
        'rule_action', o.rule_action, 'rule_verification', o.rule_verification
      ) order by m.observed_at desc, m.id desc)
      from visible_rows m
      join public.mb_records r on (r.user_id, r.id) = (m.user_id, m.record_id)
      join public.mb_patterns p on (p.user_id, p.id) = (m.user_id, m.pattern_id)
      join public.mb_occurrences o on (o.user_id, o.id) = (m.user_id, m.id)
      left join public.mb_subjects domain on (domain.user_id, domain.id) = (p.user_id, p.subject_id)
      left join public.mb_subjects subject on (subject.user_id, subject.id) = (r.user_id, r.subject_id)
      left join public.mb_courses c on (c.user_id, c.id) = (r.user_id, r.course_id)
    ), '[]'::jsonb),
    'count', (select count(*) from matches),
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
            and h.action <> 'draft'), '[]')
      ) order by o.created_at, o.id)
      from public.mb_occurrences o where o.user_id = (select auth.uid()) and o.record_id = p_record
    ), '[]'),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'scope', p.scope,
          'subject', s.name, 'retired_at', p.retired_at) order by lower(p.title), p.id)
      from public.mb_patterns p
      left join public.mb_subjects s on (s.user_id, s.id) = (p.user_id, p.subject_id)
      where p.user_id = (select auth.uid())), '[]')
  )
$$;

revoke all on function public.mb_pattern_catalog(), public.mb_search_pattern_evidence(uuid, text, jsonb, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_pattern_catalog(), public.mb_search_pattern_evidence(uuid, text, jsonb, timestamptz, uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
