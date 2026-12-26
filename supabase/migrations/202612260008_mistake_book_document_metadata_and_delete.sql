begin;

drop function public.mb_update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean);
drop function mb_private.update_library_document(uuid, integer, uuid, text, text, text, text, text, boolean);

alter table public.mb_documents drop column author, drop column edition, drop column notes;

create function mb_private.update_library_document(
  p_id uuid, p_revision integer, p_folder uuid, p_title text, p_kind text, p_archived boolean
) returns void language plpgsql security definer set search_path = '' as $$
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
    source_kind = p_kind, archived_at = case when p_archived then coalesce(d.archived_at, now()) end
    where d.user_id = owner_id and d.id = p_id and d.revision = p_revision;
end $$;

create function public.mb_update_library_document(
  p_id uuid, p_revision integer, p_folder uuid, p_title text, p_kind text, p_archived boolean
) returns void language sql security invoker set search_path = '' as $$
  select mb_private.update_library_document(p_id, p_revision, p_folder, p_title, p_kind, p_archived)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.update_library_document(uuid, integer, uuid, text, text, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;
revoke all on function mb_private.update_library_document(uuid, integer, uuid, text, text, boolean),
  public.mb_update_library_document(uuid, integer, uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function mb_private.update_library_document(uuid, integer, uuid, text, text, boolean),
  public.mb_update_library_document(uuid, integer, uuid, text, text, boolean) to authenticated;

-- Link creation and file deletion hold the same owner lock. Once deletion
-- starts, the existing link command rejects the file's non-ready state.
create or replace function mb_private.protect_library_file()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.mb_documents d join public.mb_record_documents l
      on (l.user_id, l.document_id) = (d.user_id, d.id)
    where (d.user_id, d.file_id) = (old.user_id, old.id)
  ) then
    raise exception 'Unlink this document from all mistakes before deleting it.' using errcode = '23503';
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
commit;
