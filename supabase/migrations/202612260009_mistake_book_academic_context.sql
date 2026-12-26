begin;

-- Academic Context shares Course Library's mb_years and mb_courses entities.
-- academic_year_id allows a record to belong to an academic year without a course.
alter table public.mb_records add column if not exists academic_year_id uuid;

-- Existing record course values already identify their academic year.
update public.mb_records r
  set academic_year_id = c.year_id
  from public.mb_courses c
  where c.user_id = r.user_id and c.id = r.course_id and r.academic_year_id is null;

-- Safely map legacy Subject names when exactly one Course with that name exists
-- for the owner. Unmatched or ambiguous legacy subjects stay in subject_id.
with unique_course_matches as (
  select r.id,
    (array_agg(c.id order by c.id))[1] as course_id,
    (array_agg(c.year_id order by c.id))[1] as year_id
  from public.mb_records r
  join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
  join public.mb_courses c on c.user_id = r.user_id and lower(c.name) = lower(s.name)
  where r.course_id is null and r.academic_year_id is null
  group by r.id
  having count(*) = 1
)
update public.mb_records r
  set course_id = m.course_id, academic_year_id = m.year_id
  from unique_course_matches m
  where m.id = r.id;

alter table public.mb_records
  add constraint mb_records_academic_year_fk
  foreign key (user_id, academic_year_id) references public.mb_years (user_id, id);

alter table public.mb_courses
  add constraint mb_courses_year_identity unique (user_id, year_id, id);

alter table public.mb_records
  add constraint mb_records_course_year_fk
  foreign key (user_id, academic_year_id, course_id)
  references public.mb_courses (user_id, year_id, id);

create index if not exists mb_records_course on public.mb_records (user_id, course_id, captured_at desc, id desc);

-- Existing classification/course commands also set course_id. Keep the year
-- consistent with the course whenever a course is assigned.
create or replace function mb_private.sync_record_academic_year()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.course_id is not null then
    select c.year_id into new.academic_year_id
      from public.mb_courses c
      where c.user_id = new.user_id and c.id = new.course_id;
  end if;
  return new;
end $$;

revoke all on function mb_private.sync_record_academic_year()
  from public, anon, authenticated, service_role;

create trigger mb_sync_record_academic_year
  before insert or update of course_id on public.mb_records
  for each row execute function mb_private.sync_record_academic_year();

grant update (academic_year_id) on public.mb_records to mb_record_writer;

create function mb_private.save_record_academic_context(
  p_id uuid, p_expected_revision integer,
  p_year_id uuid, p_year_name text, p_course_id uuid, p_course_name text
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_records;
  year_label text := nullif(mb_private.trim_whitespace(p_year_name), '');
  course_label text := nullif(mb_private.trim_whitespace(p_course_name), '');
  resolved_year uuid;
  resolved_course uuid;
  course_parent uuid;
  new_id uuid;
begin
  item := mb_private.lock_record(p_id, p_expected_revision);

  if p_year_id is not null then
    select y.id into resolved_year from public.mb_years y
      where y.user_id = owner_id and y.id = p_year_id;
    if not found then raise exception 'Academic year not found' using errcode = 'P0002'; end if;
  elsif year_label is not null then
    if char_length(year_label) > 100 then
      raise exception 'Academic year name is too long' using errcode = '22023';
    end if;
    select y.id into resolved_year from public.mb_years y
      where y.user_id = owner_id and lower(y.name) = lower(year_label)
      order by y.created_at, y.id limit 1;
    if not found then
      new_id := gen_random_uuid();
      begin
        insert into public.mb_years (id, user_id, name) values (new_id, owner_id, year_label);
        resolved_year := new_id;
      exception when unique_violation then
        select y.id into resolved_year from public.mb_years y
          where y.user_id = owner_id and lower(y.name) = lower(year_label)
          order by y.created_at, y.id limit 1;
      end;
    end if;
  end if;

  if p_course_id is not null then
    select c.id, c.year_id into resolved_course, course_parent
      from public.mb_courses c where c.user_id = owner_id and c.id = p_course_id;
    if not found then raise exception 'Course not found' using errcode = 'P0002'; end if;
    if resolved_year is not null and resolved_year is distinct from course_parent then
      raise exception 'Course does not belong to the selected academic year' using errcode = '22023';
    end if;
    resolved_year := course_parent;
  elsif course_label is not null then
    if resolved_year is null then
      raise exception 'Choose an academic year before creating a course' using errcode = '22023';
    end if;
    if char_length(course_label) > 100 then
      raise exception 'Course name is too long' using errcode = '22023';
    end if;
    select c.id into resolved_course from public.mb_courses c
      where c.user_id = owner_id and c.year_id = resolved_year and lower(c.name) = lower(course_label)
      limit 1;
    if not found then
      new_id := gen_random_uuid();
      begin
        insert into public.mb_courses (id, user_id, year_id, name) values (new_id, owner_id, resolved_year, course_label);
        resolved_course := new_id;
      exception when unique_violation then
        select c.id into resolved_course from public.mb_courses c
          where c.user_id = owner_id and c.year_id = resolved_year and lower(c.name) = lower(course_label)
          limit 1;
      end;
      -- Reuse the owner's existing Resource Type definitions under the new course.
      insert into public.mb_resource_types (id, user_id, course_id, name)
        select gen_random_uuid(), owner_id, resolved_course, names.name
        from (
          select distinct on (lower(t.name)) t.name
          from public.mb_resource_types t
          where t.user_id = owner_id and t.archived_at is null
          order by lower(t.name), t.created_at, t.id
        ) names;
    end if;
  end if;

  update public.mb_records r
    set academic_year_id = resolved_year, course_id = resolved_course
    where r.user_id = owner_id and r.id = item.id
    returning * into strict item;
  return item;
end $$;

create function public.mb_save_record_academic_context(
  p_id uuid, p_expected_revision integer,
  p_year_id uuid, p_year_name text, p_course_id uuid, p_course_name text
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.save_record_academic_context(p_id, p_expected_revision,
    p_year_id, p_year_name, p_course_id, p_course_name)
$$;

create function public.mb_academic_context_options()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'years', coalesce((
      select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name, 'archived_at', y.archived_at)
        order by lower(y.name), y.id)
      from public.mb_years y where y.user_id = (select auth.uid())
    ), '[]'::jsonb),
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'year_id', c.year_id, 'name', c.name, 'archived_at', c.archived_at)
        order by lower(c.name), c.id)
      from public.mb_courses c where c.user_id = (select auth.uid())
    ), '[]'::jsonb)
  )
$$;

create function public.mb_course_records(p_course uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'captured_text', r.captured_text, 'image_capture_number', r.image_capture_number,
      'question_source', r.question_source, 'question_md', r.question_md,
      'captured_at', r.captured_at, 'workflow', r.workflow, 'archived_at', r.archived_at
    ) order by r.captured_at desc, r.id desc)
    from (
      select * from public.mb_records
      where user_id = (select auth.uid()) and published_at is not null and course_id = p_course
      order by captured_at desc, id desc limit 500
    ) r
  ), '[]'::jsonb)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.save_record_academic_context(uuid, integer, uuid, text, uuid, text) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function
  mb_private.save_record_academic_context(uuid, integer, uuid, text, uuid, text),
  public.mb_save_record_academic_context(uuid, integer, uuid, text, uuid, text),
  public.mb_academic_context_options(), public.mb_course_records(uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.save_record_academic_context(uuid, integer, uuid, text, uuid, text),
  public.mb_save_record_academic_context(uuid, integer, uuid, text, uuid, text),
  public.mb_academic_context_options(), public.mb_course_records(uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
