begin;

-- Revise S3.2: keep a single Pattern type. Every Pattern is global and
-- independent of academic context. Direct occurrence assignments stay intact.

drop function if exists public.mb_set_pattern_link(uuid, uuid, boolean, text);
drop function if exists mb_private.set_pattern_link(uuid, uuid, boolean, text);
drop function if exists public.mb_search_pattern_evidence(uuid, text, jsonb, timestamptz, uuid);
drop function if exists public.mb_pattern_catalog();
drop function if exists public.mb_save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean);
drop function if exists mb_private.save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean);

drop policy if exists mb_pattern_links_read on public.mb_pattern_links;
drop policy if exists mb_pattern_links_write on public.mb_pattern_links;
drop table if exists public.mb_pattern_links;

drop policy if exists mb_pattern_subjects_read on public.mb_subjects;
drop policy if exists mb_pattern_subjects_create on public.mb_subjects;
drop policy if exists mb_pattern_topics_read on public.mb_topics;
revoke select, insert (user_id, name) on public.mb_subjects from mb_record_writer;
revoke select on public.mb_topics from mb_record_writer;

drop index if exists public.mb_patterns_global_title;
drop index if exists public.mb_patterns_domain_title;

-- Former Domain Patterns in different subjects can share a title. Keep every
-- Pattern and its evidence; disambiguate only colliding titles deterministically.
alter table public.mb_patterns disable trigger mb_stamp_revision;
do $$
declare
  item record;
  candidate text;
  suffix integer;
begin
  for item in
    select id, user_id, title from (
      select p.id, p.user_id, p.title,
        row_number() over (partition by p.user_id, lower(p.title) order by p.created_at, p.id) as rn
      from public.mb_patterns p
    ) duplicates where rn > 1
  loop
    suffix := 2;
    loop
      candidate := left(item.title, 180 - char_length(' (' || suffix || ')')) || ' (' || suffix || ')';
      exit when not exists (
        select 1 from public.mb_patterns p
        where p.user_id = item.user_id and lower(p.title) = lower(candidate)
      );
      suffix := suffix + 1;
    end loop;
    update public.mb_patterns set title = candidate where id = item.id;
  end loop;
end $$;
alter table public.mb_patterns enable trigger mb_stamp_revision;

alter table public.mb_patterns
  drop constraint if exists mb_pattern_scope,
  drop column subject_id,
  drop column topic_id,
  drop column scope;

create unique index mb_patterns_owner_title on public.mb_patterns (user_id, lower(title));

create function mb_private.save_pattern(
  p_id uuid, p_expected_revision integer, p_title text, p_shared_cause text, p_rule text, p_retired boolean
) returns public.mb_patterns language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_patterns;
  title_value text := nullif(mb_private.trim_whitespace(p_title), '');
  cause_value text := nullif(mb_private.trim_whitespace(p_shared_cause), '');
  rule_value text := nullif(mb_private.trim_whitespace(p_rule), '');
begin
  if p_id is null or title_value is null or p_retired is null then
    raise exception 'A Pattern requires a title' using errcode = '22023';
  end if;
  select p.* into item from public.mb_patterns p where p.user_id = owner_id and p.id = p_id for update;
  if not found then
    if p_expected_revision is not null then raise exception 'Pattern is unavailable' using errcode = 'P0002'; end if;
    insert into public.mb_patterns (id, user_id, title, shared_cause, rule, retired_at)
      values (p_id, owner_id, title_value, cause_value, rule_value, case when p_retired then now() end)
      returning * into item;
    return item;
  end if;
  if (item.title, item.shared_cause, item.rule, item.retired_at is not null)
    is not distinct from (title_value, cause_value, rule_value, p_retired) then
    return item;
  end if;
  if item.revision is distinct from p_expected_revision then raise exception 'Pattern revision conflict'; end if;
  update public.mb_patterns p set title = title_value, shared_cause = cause_value, rule = rule_value,
    retired_at = case when p_retired then coalesce(p.retired_at, now()) end
    where p.user_id = owner_id and p.id = p_id returning * into item;
  return item;
end $$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.save_pattern(uuid, integer, text, text, text, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create function public.mb_save_pattern(
  p_id uuid, p_expected_revision integer, p_title text, p_shared_cause text, p_rule text, p_retired boolean
) returns public.mb_patterns language sql security invoker set search_path = '' as $$
  select mb_private.save_pattern(p_id, p_expected_revision, p_title, p_shared_cause, p_rule, p_retired)
$$;

create function public.mb_pattern_catalog()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with owned_patterns as materialized (
    select id, title, shared_cause, rule, retired_at, revision
    from public.mb_patterns where user_id = (select auth.uid())
  ), direct_counts as materialized (
    select o.pattern_id, count(*) as total
    from public.mb_occurrences o
    where o.user_id = (select auth.uid()) and o.confirmed_at is not null and o.voided_at is null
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

create function public.mb_search_pattern_evidence(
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
            and h.action <> 'draft'), '[]')
      ) order by o.created_at, o.id)
      from public.mb_occurrences o where o.user_id = (select auth.uid()) and o.record_id = p_record
    ), '[]'),
    'patterns', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title,
          'retired_at', p.retired_at) order by lower(p.title), p.id)
      from public.mb_patterns p where p.user_id = (select auth.uid())), '[]')
  )
$$;

revoke all on function
  mb_private.save_pattern(uuid, integer, text, text, text, boolean),
  public.mb_save_pattern(uuid, integer, text, text, text, boolean),
  public.mb_pattern_catalog(),
  public.mb_search_pattern_evidence(uuid, jsonb, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.save_pattern(uuid, integer, text, text, text, boolean),
  public.mb_save_pattern(uuid, integer, text, text, text, boolean),
  public.mb_pattern_catalog(),
  public.mb_search_pattern_evidence(uuid, jsonb, timestamptz, uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
