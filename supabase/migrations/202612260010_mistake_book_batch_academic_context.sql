begin;

create function mb_private.batch_save_record_academic_context(
  p_records jsonb, p_change_year boolean, p_year_id uuid, p_year_name text,
  p_change_course boolean, p_course_id uuid, p_course_name text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item record;
  locked_count integer;
  matching_year uuid := p_year_id;
  desired_course uuid;
  status text;
  results jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception 'Invalid selection'; end if;
  if jsonb_array_length(p_records) not between 1 and 50 then raise exception 'Select 1 to 50 records'; end if;
  if (select count(distinct x.id) from jsonb_to_recordset(p_records) x(id uuid, revision integer))
    <> jsonb_array_length(p_records) or exists (
      select 1 from jsonb_to_recordset(p_records) x(id uuid, revision integer)
      where x.revision is null or x.revision < 1
    ) then raise exception 'Invalid selection'; end if;
  if p_change_year is null or p_change_course is null or not (p_change_year or p_change_course)
    or (not p_change_year and (p_year_id is not null or p_year_name is not null))
    or (not p_change_course and (p_course_id is not null or p_course_name is not null))
    or (p_year_id is not null and p_year_name is not null)
    or (p_course_id is not null and p_course_name is not null)
    or ((p_course_id is not null or p_course_name is not null) and (p_year_id is null and p_year_name is null))
    or (p_year_name is not null and mb_private.trim_whitespace(p_year_name) = '')
    or (p_course_name is not null and mb_private.trim_whitespace(p_course_name) = '')
  then raise exception 'Invalid academic context change' using errcode = '22023'; end if;

  -- As with batch archive, check the whole selection before changing any row.
  perform r.id from public.mb_records r
    join jsonb_to_recordset(p_records) x(id uuid, revision integer) on x.id = r.id
    where r.user_id = owner_id and r.published_at is not null
    order by r.id for update of r;
  get diagnostics locked_count = row_count;
  if locked_count <> jsonb_array_length(p_records) then raise exception 'Some records are unavailable'; end if;

  if p_year_name is not null then
    select y.id into matching_year from public.mb_years y
      where y.user_id = owner_id and lower(y.name) = lower(mb_private.trim_whitespace(p_year_name));
  end if;

  for item in
    select r.id, r.revision, r.academic_year_id, r.course_id, x.revision as expected_revision
    from public.mb_records r join jsonb_to_recordset(p_records) x(id uuid, revision integer) on x.id = r.id
    where r.user_id = owner_id order by r.id
  loop
    if item.revision <> item.expected_revision then
      status := 'stale';
    else
      -- An unchanged course follows the record only while it belongs to the selected year.
      desired_course := case when p_change_course then p_course_id
        when not p_change_year or item.academic_year_id = matching_year then item.course_id end;
      begin
        perform mb_private.save_record_academic_context(item.id, item.revision,
          case when p_change_year then p_year_id else item.academic_year_id end,
          p_year_name, desired_course, p_course_name);
        status := 'updated';
      exception when invalid_parameter_value or no_data_found or integrity_constraint_violation then
        status := 'failed';
      end;
    end if;
    results := results || jsonb_build_object('id', item.id, 'status', status);
  end loop;
  return results;
end $$;

create function public.mb_batch_save_record_academic_context(
  p_records jsonb, p_change_year boolean, p_year_id uuid, p_year_name text,
  p_change_course boolean, p_course_id uuid, p_course_name text
) returns jsonb language sql security invoker set search_path = '' as $$
  select mb_private.batch_save_record_academic_context(p_records, p_change_year, p_year_id, p_year_name,
    p_change_course, p_course_id, p_course_name)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.batch_save_record_academic_context(jsonb, boolean, uuid, text, boolean, uuid, text)
  owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function mb_private.batch_save_record_academic_context(jsonb, boolean, uuid, text, boolean, uuid, text),
  public.mb_batch_save_record_academic_context(jsonb, boolean, uuid, text, boolean, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function mb_private.batch_save_record_academic_context(jsonb, boolean, uuid, text, boolean, uuid, text),
  public.mb_batch_save_record_academic_context(jsonb, boolean, uuid, text, boolean, uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
