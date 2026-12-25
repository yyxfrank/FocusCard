begin;

create or replace function public.mb_search_records(
  p_archived boolean, p_text text, p_from timestamptz, p_until timestamptz,
  p_subjects uuid[], p_topics uuid[], p_kinds text[],
  p_error_types text[], p_tags text[], p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select r.id, r.user_id, r.captured_text, r.captured_at, r.created_at, r.workflow,
      r.published_at, r.archived_at, r.revision
    from public.mb_records r
    left join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
    left join public.mb_topics t on (t.user_id, t.id) = (r.user_id, r.topic_id)
    where r.user_id = (select auth.uid()) and r.published_at is not null
      and (r.archived_at is not null) = p_archived
      and (p_from is null or r.captured_at >= p_from) and (p_until is null or r.captured_at < p_until)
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

-- Older clients can keep their RPC signature. Both queries use captured_at.
create or replace function public.mb_search_records(
  p_archived boolean, p_text text, p_from timestamptz, p_until timestamptz,
  p_observed boolean, p_subjects uuid[], p_topics uuid[], p_kinds text[],
  p_error_types text[], p_tags text[], p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.mb_search_records(p_archived, p_text, p_from, p_until, p_subjects, p_topics,
    p_kinds, p_error_types, p_tags, p_before, p_before_id)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create or replace function mb_private.batch_set_record_archived(p_records jsonb, p_archived boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.request_user_id();
  item record;
  results jsonb := '[]'::jsonb;
  locked_count integer;
begin
  if owner_id is null then raise exception 'Sign in to use Mistake Book'; end if;
  if p_archived is null then raise exception 'Archive choice required'; end if;
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception 'Invalid selection'; end if;
  if jsonb_array_length(p_records) not between 1 and 50 then raise exception 'Select 1 to 50 records'; end if;
  if (select count(distinct x.id) from jsonb_to_recordset(p_records) x(id uuid, revision integer))
    <> jsonb_array_length(p_records) or exists (
      select 1 from jsonb_to_recordset(p_records) x(id uuid, revision integer)
      where x.revision is null or x.revision < 1
    ) then raise exception 'Invalid selection'; end if;

  -- Reject the entire selection if any record is unavailable, before writing.
  perform r.id from public.mb_records r
    join jsonb_to_recordset(p_records) x(id uuid) on x.id = r.id
    where r.user_id = owner_id and r.published_at is not null
    order by r.id for update of r;
  get diagnostics locked_count = row_count;
  if locked_count <> jsonb_array_length(p_records) then raise exception 'Some records are unavailable'; end if;

  for item in
    select r.id, r.revision, x.revision as expected_revision from public.mb_records r
    join jsonb_to_recordset(p_records) x(id uuid, revision integer) on x.id = r.id
    where r.user_id = owner_id order by r.id
  loop
    if item.revision <> item.expected_revision then
      results := results || jsonb_build_object('id', item.id, 'status', 'stale');
    else
      perform mb_private.set_record_archived(item.id, item.revision, p_archived);
      results := results || jsonb_build_object('id', item.id, 'status', 'updated');
    end if;
  end loop;
  return results;
end $$;

alter function mb_private.batch_set_record_archived(jsonb, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create or replace function public.mb_batch_set_record_archived(p_records jsonb, p_archived boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select mb_private.batch_set_record_archived(p_records, p_archived)
$$;

revoke all on function
  public.mb_search_records(boolean, text, timestamptz, timestamptz, uuid[], uuid[], text[], text[], text[], timestamptz, uuid),
  mb_private.batch_set_record_archived(jsonb, boolean), public.mb_batch_set_record_archived(jsonb, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  public.mb_search_records(boolean, text, timestamptz, timestamptz, uuid[], uuid[], text[], text[], text[], timestamptz, uuid),
  mb_private.batch_set_record_archived(jsonb, boolean), public.mb_batch_set_record_archived(jsonb, boolean)
  to authenticated;

notify pgrst, 'reload schema';
commit;
