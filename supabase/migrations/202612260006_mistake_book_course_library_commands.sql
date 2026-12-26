begin;

grant insert (archived_at) on public.mb_years, public.mb_courses, public.mb_resource_types to mb_record_writer;

create function public.mb_library_catalog()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'years', coalesce((select jsonb_agg(y order by lower(y.name), y.id) from public.mb_years y where y.user_id = auth.uid()), '[]'),
    'courses', coalesce((select jsonb_agg(c order by lower(c.name), c.id) from public.mb_courses c where c.user_id = auth.uid()), '[]'),
    'types', coalesce((select jsonb_agg(t order by lower(t.name), t.id) from public.mb_resource_types t where t.user_id = auth.uid()), '[]'),
    'documents', coalesce((
      select jsonb_agg(to_jsonb(d) - 'upload_request' order by lower(d.title), d.id)
      from (
        select d.*, f.state, f.media_type, f.expected_bytes, f.expires_at
        from public.mb_documents d join public.mb_files f on (f.user_id, f.id) = (d.user_id, d.file_id)
        where d.user_id = auth.uid()
      ) d
    ), '[]')
  )
$$;

create function public.mb_record_sources(p_record uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'links', coalesce((select jsonb_agg(l order by l.created_at, l.id) from public.mb_record_documents l
      where l.user_id = auth.uid() and l.record_id = p_record), '[]'),
    'conflicts', coalesce((select jsonb_agg(n order by n.created_at, n.id) from public.mb_source_conflicts n
      where n.user_id = auth.uid() and n.record_id = p_record), '[]')
  )
$$;

create function mb_private.active_library_type(p_owner uuid, p_type uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.mb_resource_types t
    join public.mb_courses c on (c.user_id, c.id) = (t.user_id, t.course_id)
    join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
    where t.user_id = p_owner and t.id = p_type
      and t.archived_at is null and c.archived_at is null and y.archived_at is null
  )
$$;

create function mb_private.save_library_folder(p_kind text, p_id uuid, p_parent uuid, p_name text, p_revision integer, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  label text := nullif(mb_private.trim_whitespace(p_name), '');
  archived timestamptz := case when p_archived then now() end;
  existing_parent uuid;
begin
  if p_id is null or label is null or char_length(label) > 100 or p_archived is null then
    raise exception 'Invalid library folder' using errcode = '22023';
  end if;
  case p_kind
  when 'year' then
    if p_parent is not null then raise exception 'Academic years have no parent' using errcode = '22023'; end if;
    if p_revision is null then
      insert into public.mb_years (id, user_id, name, archived_at) values (p_id, owner_id, label, archived)
        on conflict (id) do nothing;
      if not found then
        perform 1 from public.mb_years y where y.user_id = owner_id and y.id = p_id
          and y.name = label and (y.archived_at is not null) = p_archived;
      end if;
    else
      update public.mb_years y set name = label, archived_at = case when p_archived then coalesce(y.archived_at, archived) end
        where y.user_id = owner_id and y.id = p_id and y.revision = p_revision;
    end if;
  when 'course' then
    select c.year_id into existing_parent from public.mb_courses c where c.user_id = owner_id and c.id = p_id;
    if p_parent is null or (p_parent is distinct from existing_parent and not exists (
      select 1 from public.mb_years y where y.user_id = owner_id and y.id = p_parent and y.archived_at is null
    )) then raise exception 'Choose an active academic year' using errcode = 'P0002'; end if;
    if p_revision is null then
      insert into public.mb_courses (id, user_id, year_id, name, archived_at) values (p_id, owner_id, p_parent, label, archived)
        on conflict (id) do nothing;
      if not found then
        perform 1 from public.mb_courses c where c.user_id = owner_id and c.id = p_id
          and c.year_id = p_parent and c.name = label and (c.archived_at is not null) = p_archived;
      end if;
    else
      update public.mb_courses c set year_id = p_parent, name = label, archived_at = case when p_archived then coalesce(c.archived_at, archived) end
        where c.user_id = owner_id and c.id = p_id and c.revision = p_revision;
    end if;
  when 'type' then
    select t.course_id into existing_parent from public.mb_resource_types t where t.user_id = owner_id and t.id = p_id;
    if p_parent is null or (p_parent is distinct from existing_parent and not exists (
      select 1 from public.mb_courses c join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
      where c.user_id = owner_id and c.id = p_parent and c.archived_at is null and y.archived_at is null
    )) then raise exception 'Choose an active course' using errcode = 'P0002'; end if;
    if p_revision is null then
      insert into public.mb_resource_types (id, user_id, course_id, name, archived_at) values (p_id, owner_id, p_parent, label, archived)
        on conflict (id) do nothing;
      if not found then
        perform 1 from public.mb_resource_types t where t.user_id = owner_id and t.id = p_id
          and t.course_id = p_parent and t.name = label and (t.archived_at is not null) = p_archived;
      end if;
    else
      update public.mb_resource_types t set course_id = p_parent, name = label, archived_at = case when p_archived then coalesce(t.archived_at, archived) end
        where t.user_id = owner_id and t.id = p_id and t.revision = p_revision;
    end if;
  else raise exception 'Invalid library folder type' using errcode = '22023';
  end case;
  if not found then raise exception 'Library folder changed. Reload and retry.' using errcode = '40001'; end if;
end $$;

create function mb_private.delete_library_folder(p_kind text, p_id uuid, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := mb_private.lock_file_owner();
begin
  case p_kind
    when 'year' then delete from public.mb_years where user_id = owner_id and id = p_id and revision = p_revision;
    when 'course' then delete from public.mb_courses where user_id = owner_id and id = p_id and revision = p_revision;
    when 'type' then delete from public.mb_resource_types where user_id = owner_id and id = p_id and revision = p_revision;
    else raise exception 'Invalid library folder type' using errcode = '22023';
  end case;
  if not found then raise exception 'Library folder changed. Reload and retry.' using errcode = '40001'; end if;
end $$;

create function mb_private.reserve_library_document(p_id uuid, p_file uuid, p_folder uuid, p_title text, p_kind text, p_filename text, p_bytes bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  label text := nullif(mb_private.trim_whitespace(p_title), '');
  input jsonb := jsonb_build_array(p_file, p_folder, label, p_kind, p_filename, p_bytes);
  existing jsonb;
begin
  select d.upload_request into existing from public.mb_documents d where d.user_id = owner_id and d.id = p_id;
  if found then
    if existing is distinct from input then raise exception 'Document upload ID was already used' using errcode = '23505'; end if;
    return;
  end if;
  if not mb_private.active_library_type(owner_id, p_folder) then
    raise exception 'Choose an active resource type' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.mb_files f where f.user_id = owner_id and f.id = p_file) then
    raise exception 'File upload ID was already used' using errcode = '23505';
  end if;
  perform public.mb_reserve_file(p_file, 'library_document', 'application/pdf', p_bytes);
  insert into public.mb_documents (id, user_id, resource_type_id, file_id, title, source_kind, original_filename, upload_request)
    values (p_id, owner_id, p_folder, p_file, label, p_kind, p_filename, input);
end $$;

create function mb_private.update_library_document(p_id uuid, p_revision integer, p_folder uuid, p_title text, p_kind text, p_author text, p_edition text, p_notes text, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  old_folder uuid;
begin
  select d.resource_type_id into old_folder
    from public.mb_documents d join public.mb_files f on (f.user_id, f.id) = (d.user_id, d.file_id)
    where d.user_id = owner_id and d.id = p_id and d.revision = p_revision and f.state = 'ready';
  if not found then raise exception 'Library document changed. Reload and retry.' using errcode = '40001'; end if;
  if p_archived is null or (p_folder is distinct from old_folder and not mb_private.active_library_type(owner_id, p_folder)) then
    raise exception 'Choose an active resource type' using errcode = 'P0002';
  end if;
  update public.mb_documents d set resource_type_id = p_folder, title = nullif(mb_private.trim_whitespace(p_title), ''),
    source_kind = p_kind, author = nullif(mb_private.trim_whitespace(p_author), ''), edition = nullif(mb_private.trim_whitespace(p_edition), ''),
    notes = nullif(mb_private.trim_whitespace(p_notes), ''),
    archived_at = case when p_archived then coalesce(d.archived_at, now()) end
    where d.user_id = owner_id and d.id = p_id and d.revision = p_revision;
end $$;

create function mb_private.set_record_course(p_id uuid, p_revision integer, p_course uuid)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_records := mb_private.lock_record(p_id, p_revision);
begin
  if p_course is not null and p_course is distinct from item.course_id and not exists (
    select 1 from public.mb_courses c join public.mb_years y on (y.user_id, y.id) = (c.user_id, c.year_id)
    where c.user_id = owner_id and c.id = p_course and c.archived_at is null and y.archived_at is null
  ) then raise exception 'Choose an active course' using errcode = 'P0002'; end if;
  if p_course is distinct from item.course_id then
    update public.mb_records r set course_id = p_course where r.user_id = owner_id and r.id = p_id returning * into strict item;
  end if;
  return item;
end $$;

create function mb_private.save_record_document(p_id uuid, p_record uuid, p_document uuid, p_page integer, p_question text, p_note text, p_revision integer, p_cross_course boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  record_course uuid;
  document_course uuid;
  question_text text := nullif(mb_private.trim_whitespace(p_question), '');
  note_text text := nullif(mb_private.trim_whitespace(p_note), '');
begin
  select r.course_id into record_course from public.mb_records r
    where r.user_id = owner_id and r.id = p_record and r.published_at is not null for update;
  if not found then raise exception 'Record not found' using errcode = 'P0002'; end if;

  if p_revision is null then
    perform 1 from public.mb_record_documents l where l.user_id = owner_id and l.id = p_id
      and (l.record_id, l.document_id, l.page, l.question, l.note) is not distinct from
        (p_record, p_document, p_page, question_text, note_text);
    if found then return; end if;
    select t.course_id into document_course from public.mb_documents d
      join public.mb_files f on (f.user_id, f.id) = (d.user_id, d.file_id)
      join public.mb_resource_types t on (t.user_id, t.id) = (d.user_id, d.resource_type_id)
      where d.user_id = owner_id and d.id = p_document and d.archived_at is null and f.state = 'ready'
        and mb_private.active_library_type(owner_id, t.id);
    if not found then raise exception 'Document not available' using errcode = 'P0002'; end if;
    if document_course is distinct from record_course and p_cross_course is distinct from true then
      raise exception 'Confirm selection from another course' using errcode = '22023';
    end if;
    insert into public.mb_record_documents (id, user_id, record_id, document_id, page, question, note)
      values (p_id, owner_id, p_record, p_document, p_page, question_text, note_text);
  else
    update public.mb_record_documents l set page = p_page, question = question_text, note = note_text
      where l.user_id = owner_id and l.id = p_id and l.record_id = p_record and l.document_id = p_document and l.revision = p_revision;
    if not found then raise exception 'Source link changed. Reload and retry.' using errcode = '40001'; end if;
  end if;
end $$;

create function mb_private.delete_record_document(p_id uuid, p_record uuid, p_revision integer)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := mb_private.lock_file_owner();
begin
  delete from public.mb_record_documents l where l.user_id = owner_id and l.id = p_id and l.record_id = p_record and l.revision = p_revision;
  if not found then raise exception 'Source link changed. Reload and retry.' using errcode = '40001'; end if;
end $$;

create function mb_private.save_source_conflict(p_id uuid, p_record uuid, p_first uuid, p_second uuid, p_note text, p_remove boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := mb_private.lock_file_owner();
begin
  if p_remove then
    delete from public.mb_source_conflicts n where n.user_id = owner_id and n.id = p_id and n.record_id = p_record;
  else
    insert into public.mb_source_conflicts (id, user_id, record_id, first_link_id, second_link_id, note)
      values (p_id, owner_id, p_record, p_first, p_second, nullif(mb_private.trim_whitespace(p_note), ''))
      on conflict (id) do nothing;
    if not found and not exists (select 1 from public.mb_source_conflicts n where n.user_id = owner_id and n.id = p_id
      and (n.record_id, n.first_link_id, n.second_link_id, n.note) =
        (p_record, p_first, p_second, mb_private.trim_whitespace(p_note))
    ) then raise exception 'Conflict note ID was already used' using errcode = '23505'; end if;
  end if;
end $$;

create function public.mb_save_library_folder(p_kind text, p_id uuid, p_parent uuid, p_name text, p_revision integer, p_archived boolean)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.save_library_folder(p_kind, p_id, p_parent, p_name, p_revision, p_archived)
$$;

create function public.mb_delete_library_folder(p_kind text, p_id uuid, p_revision integer)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.delete_library_folder(p_kind, p_id, p_revision)
$$;

create function public.mb_reserve_library_document(p_id uuid, p_file uuid, p_folder uuid, p_title text, p_kind text, p_filename text, p_bytes bigint)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.reserve_library_document(p_id, p_file, p_folder, p_title, p_kind, p_filename, p_bytes)
$$;

create function public.mb_update_library_document(p_id uuid, p_revision integer, p_folder uuid, p_title text, p_kind text, p_author text, p_edition text, p_notes text, p_archived boolean)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.update_library_document(p_id, p_revision, p_folder, p_title, p_kind, p_author, p_edition, p_notes, p_archived)
$$;

create function public.mb_set_record_course(p_id uuid, p_revision integer, p_course uuid)
returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.set_record_course(p_id, p_revision, p_course)
$$;

create function public.mb_save_record_document(p_id uuid, p_record uuid, p_document uuid, p_page integer, p_question text, p_note text, p_revision integer, p_cross_course boolean)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.save_record_document(p_id, p_record, p_document, p_page, p_question, p_note, p_revision, p_cross_course)
$$;

create function public.mb_delete_record_document(p_id uuid, p_record uuid, p_revision integer)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.delete_record_document(p_id, p_record, p_revision)
$$;

create function public.mb_save_source_conflict(p_id uuid, p_record uuid, p_first uuid, p_second uuid, p_note text, p_remove boolean)
returns void language sql security invoker set search_path = '' as $$
  select mb_private.save_source_conflict(p_id, p_record, p_first, p_second, p_note, p_remove)
$$;

revoke all on function mb_private.active_library_type(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function mb_private.active_library_type(uuid, uuid) to mb_record_writer;
grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.save_library_folder(text, uuid, uuid, text, integer, boolean) owner to mb_record_writer;
alter function mb_private.delete_library_folder(text, uuid, integer) owner to mb_record_writer;
alter function mb_private.reserve_library_document(uuid, uuid, uuid, text, text, text, bigint) owner to mb_record_writer;
alter function mb_private.update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean) owner to mb_record_writer;
alter function mb_private.set_record_course(uuid, integer, uuid) owner to mb_record_writer;
alter function mb_private.save_record_document(uuid, uuid, uuid, integer, text, text, integer, boolean) owner to mb_record_writer;
alter function mb_private.delete_record_document(uuid, uuid, integer) owner to mb_record_writer;
alter function mb_private.save_source_conflict(uuid, uuid, uuid, uuid, text, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function
  public.mb_library_catalog(), public.mb_record_sources(uuid),
  mb_private.save_library_folder(text, uuid, uuid, text, integer, boolean),
  public.mb_save_library_folder(text, uuid, uuid, text, integer, boolean),
  mb_private.delete_library_folder(text, uuid, integer),
  public.mb_delete_library_folder(text, uuid, integer),
  mb_private.reserve_library_document(uuid, uuid, uuid, text, text, text, bigint),
  public.mb_reserve_library_document(uuid, uuid, uuid, text, text, text, bigint),
  mb_private.update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean),
  public.mb_update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean),
  mb_private.set_record_course(uuid, integer, uuid),
  public.mb_set_record_course(uuid, integer, uuid),
  mb_private.save_record_document(uuid, uuid, uuid, integer, text, text, integer, boolean),
  public.mb_save_record_document(uuid, uuid, uuid, integer, text, text, integer, boolean),
  mb_private.delete_record_document(uuid, uuid, integer),
  public.mb_delete_record_document(uuid, uuid, integer),
  mb_private.save_source_conflict(uuid, uuid, uuid, uuid, text, boolean),
  public.mb_save_source_conflict(uuid, uuid, uuid, uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  public.mb_library_catalog(), public.mb_record_sources(uuid),
  mb_private.save_library_folder(text, uuid, uuid, text, integer, boolean),
  public.mb_save_library_folder(text, uuid, uuid, text, integer, boolean),
  mb_private.delete_library_folder(text, uuid, integer),
  public.mb_delete_library_folder(text, uuid, integer),
  mb_private.reserve_library_document(uuid, uuid, uuid, text, text, text, bigint),
  public.mb_reserve_library_document(uuid, uuid, uuid, text, text, text, bigint),
  mb_private.update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean),
  public.mb_update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean),
  mb_private.set_record_course(uuid, integer, uuid),
  public.mb_set_record_course(uuid, integer, uuid),
  mb_private.save_record_document(uuid, uuid, uuid, integer, text, text, integer, boolean),
  public.mb_save_record_document(uuid, uuid, uuid, integer, text, text, integer, boolean),
  mb_private.delete_record_document(uuid, uuid, integer),
  public.mb_delete_record_document(uuid, uuid, integer),
  mb_private.save_source_conflict(uuid, uuid, uuid, uuid, text, boolean),
  public.mb_save_source_conflict(uuid, uuid, uuid, uuid, text, boolean)
  to authenticated;

notify pgrst, 'reload schema';
commit;
