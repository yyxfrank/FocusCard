begin;

-- Supabase supports a rejection trigger on storage.objects. Its caller
-- permission probe rolls back, so take this lock on the actual metadata
-- write as well. Keep it until that transaction commits or rolls back.
create function mb_private.lock_file_for_storage_write()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1
    from public.mb_files f
    where f.object_key = new.name
      and f.user_id::text = new.owner_id
      and f.state = 'pending'
    for share;

  if not found then
    raise exception 'No pending reservation for this object' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function mb_private.lock_file_for_storage_write() from public, anon, authenticated, service_role;

create trigger mb_lock_file_for_storage_write
before insert or update of bucket_id, name, owner_id, version on storage.objects
for each row when (new.bucket_id = 'mistake-book')
execute function mb_private.lock_file_for_storage_write();

-- lock_file takes FOR UPDATE on the same row before either transition.
-- The Storage trigger locks the file only during a metadata transaction.
create or replace function public.mb_begin_file_delete(p_id uuid)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  file public.mb_files := mb_private.lock_file(p_id);
begin
  if file.state in ('deleting', 'deleted') then
    return file;
  end if;

  update public.mb_files set state = 'deleting'
    where user_id = file.user_id and id = file.id returning * into file;
  return file;
end;
$$;

create or replace function public.mb_finish_file_delete(p_id uuid)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  file public.mb_files := mb_private.lock_file(p_id);
begin
  if file.state = 'deleted' then
    return file;
  end if;
  if file.state <> 'deleting' then
    raise exception 'File deletion has not started' using errcode = '55000';
  end if;
  if exists (
    select 1 from storage.objects o where o.bucket_id = 'mistake-book' and o.name = file.object_key
  ) then
    return file;
  end if;

  update public.mb_files set state = 'deleted', charged_bytes = 0
    where user_id = file.user_id and id = file.id returning * into file;
  return file;
end;
$$;

alter policy mb_objects_select_guard on storage.objects
  using (bucket_id <> 'mistake-book' or (
    owner_id = (select auth.uid()::text) and exists (
      select 1 from public.mb_files f
      where f.object_key = name and f.user_id = (select auth.uid())
        and (
          (f.state = 'ready' and storage.allow_only_operation('object.get_authenticated'))
          or (f.state = 'deleting' and storage.allow_only_operation('object.delete_many'))
        )
    )
  ));

alter policy mb_objects_delete_guard on storage.objects
  using (bucket_id <> 'mistake-book' or (
    storage.allow_only_operation('object.delete_many') and owner_id = (select auth.uid()::text)
    and exists (
      select 1 from public.mb_files f
      where f.object_key = name and f.user_id = (select auth.uid()) and f.state = 'deleting'
    )
  ));

alter table public.mb_files drop column delete_after;
alter table mb_private.file_settings drop column drain_seconds;

notify pgrst, 'reload schema';
commit;
