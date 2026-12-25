begin;

create or replace function public.mb_search_records(
  p_archived boolean, p_text text, p_from timestamptz, p_until timestamptz,
  p_observed boolean, p_subjects uuid[], p_topics uuid[], p_kinds text[],
  p_error_types text[], p_tags text[], p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select r.id, r.user_id, r.captured_text, r.captured_at, r.created_at, r.workflow,
      r.published_at, r.archived_at, r.revision
    from public.mb_records r
    left join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
    left join public.mb_topics t on (t.user_id, t.id) = (r.user_id, r.topic_id)
    cross join lateral (select case when p_observed then r.observed_at else r.captured_at end as value) dates
    where r.user_id = (select auth.uid()) and r.published_at is not null
      and (r.archived_at is not null) = p_archived
      and (p_from is null or dates.value >= p_from) and (p_until is null or dates.value < p_until)
      and (coalesce(cardinality(p_subjects), 0) = 0 or r.subject_id = any(p_subjects))
      and (coalesce(cardinality(p_topics), 0) = 0 or r.topic_id = any(p_topics))
      and (coalesce(cardinality(p_kinds), 0) = 0 or r.kind = any(p_kinds))
      and (coalesce(cardinality(p_error_types), 0) = 0 or r.initial_error_type = any(p_error_types))
      and (coalesce(cardinality(p_tags), 0) = 0 or r.tags && p_tags)
      and (coalesce(p_text, '') = '' or exists (
        select 1 from unnest(array[r.captured_text, r.note, r.question_source, r.question_md,
          r.original_reasoning_md, r.source_text, r.corrected_solution_md, s.name, t.name, r.kind,
          replace(r.capture_reason, '_', ' '), replace(r.initial_error_type, '_', ' ')] || r.tags) value
        where strpos(lower(value), lower(p_text)) > 0
      ))
  ), next_page as (
    select * from matches
    where p_before is null or (captured_at, id) < (p_before, p_before_id)
    order by captured_at desc, id desc limit 51
  ), visible_rows as (
    select * from next_page order by captured_at desc, id desc limit 50
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(row) order by captured_at desc, id desc) from visible_rows row), '[]'::jsonb),
    'count', (select count(*) from matches),
    'hasMore', (select count(*) > 50 from next_page)
  )
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create or replace function mb_private.batch_classify_records(p_records jsonb, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.request_user_id();
  item record;
  results jsonb := '[]'::jsonb;
  locked_count integer;
begin
  if owner_id is null then raise exception 'Sign in to use Mistake Book'; end if;
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception 'Invalid selection'; end if;
  if jsonb_array_length(p_records) not between 1 and 50 then raise exception 'Select 1 to 50 records'; end if;
  if jsonb_typeof(p_changes) is distinct from 'object' or p_changes = '{}'::jsonb
    or exists (select 1 from jsonb_object_keys(p_changes) as key
      where key not in ('kind', 'initial_error_type', 'subject_id', 'topic_id', 'tags')) then
    raise exception 'Invalid classification changes';
  end if;
  if p_changes ? 'tags' and jsonb_typeof(p_changes->'tags') not in ('array', 'null') then
    raise exception 'Invalid tags';
  end if;
  if (select count(distinct x.id) from jsonb_to_recordset(p_records) x(id uuid, revision integer))
    <> jsonb_array_length(p_records) or exists (
      select 1 from jsonb_to_recordset(p_records) x(id uuid, revision integer)
      where x.revision is null or x.revision < 1
    ) then raise exception 'Invalid selection'; end if;

  -- Lock every owned selection in UUID order before making any changes.
  perform r.id from public.mb_records r
    join jsonb_to_recordset(p_records) x(id uuid) on x.id = r.id
    where r.user_id = owner_id and r.published_at is not null
    order by r.id for update of r;
  get diagnostics locked_count = row_count;
  if locked_count <> jsonb_array_length(p_records) then raise exception 'Some records are unavailable'; end if;

  for item in
    select r.*, x.revision as expected_revision from public.mb_records r
    join jsonb_to_recordset(p_records) x(id uuid, revision integer) on x.id = r.id
    where r.user_id = owner_id order by r.id
  loop
    if item.revision <> item.expected_revision then
      results := results || jsonb_build_object('id', item.id, 'status', 'stale');
      continue;
    end if;
    begin
      perform mb_private.save_record_classification(item.id, item.revision,
        case when p_changes ? 'kind' then p_changes->>'kind' else item.kind end,
        case when p_changes ? 'initial_error_type' then p_changes->>'initial_error_type' else item.initial_error_type end,
        case when p_changes ? 'subject_id' then (p_changes->>'subject_id')::uuid else item.subject_id end,
        case when p_changes ? 'topic_id' then (p_changes->>'topic_id')::uuid else item.topic_id end,
        case when p_changes->'tags' = 'null'::jsonb then array[]::text[]
          when p_changes ? 'tags' then array(select jsonb_array_elements_text(p_changes->'tags'))
          else item.tags end
      );
      results := results || jsonb_build_object('id', item.id, 'status', 'updated');
    exception when check_violation or foreign_key_violation or invalid_text_representation then
      results := results || jsonb_build_object('id', item.id, 'status', 'failed');
    end;
  end loop;
  return results;
end $$;

alter function mb_private.batch_classify_records(jsonb, jsonb) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create or replace function public.mb_batch_classify_records(p_records jsonb, p_changes jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select mb_private.batch_classify_records(p_records, p_changes)
$$;

revoke all on function
  public.mb_search_records(boolean, text, timestamptz, timestamptz, boolean, uuid[], uuid[], text[], text[], text[], timestamptz, uuid),
  mb_private.batch_classify_records(jsonb, jsonb), public.mb_batch_classify_records(jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  public.mb_search_records(boolean, text, timestamptz, timestamptz, boolean, uuid[], uuid[], text[], text[], text[], timestamptz, uuid),
  mb_private.batch_classify_records(jsonb, jsonb), public.mb_batch_classify_records(jsonb, jsonb)
  to authenticated;

notify pgrst, 'reload schema';
commit;
