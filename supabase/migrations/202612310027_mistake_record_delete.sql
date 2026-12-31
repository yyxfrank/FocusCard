begin;

-- Keep a minimal receipt for ambiguous responses and subsequent Storage cleanup.
create table mb_private.deleted_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id uuid not null,
  revision integer not null,
  file_ids uuid[] not null,
  primary key (user_id, record_id)
);
alter table mb_private.deleted_records enable row level security;
revoke all on mb_private.deleted_records from public, anon, authenticated, service_role;

create function mb_private.reject_deleted_record_reuse()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize a retry of the same capture against deletion of the record.
  perform pg_advisory_xact_lock(hashtextextended('mb-files/' || new.user_id::text, 0));
  if exists (select 1 from mb_private.deleted_records d where (d.user_id, d.record_id) = (new.user_id, new.id)) then
    raise exception 'This capture was deleted' using errcode = '23505';
  end if;
  return new;
end
$$;

create trigger mb_reject_deleted_record_reuse before insert on public.mb_records
  for each row execute function mb_private.reject_deleted_record_reuse();

create function public.mb_delete_record(p_id uuid, p_expected_revision integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  saved_revision integer;
  attachments uuid[];
  attachment_id uuid;
begin
  select d.revision into saved_revision from mb_private.deleted_records d
    where d.user_id = caller and d.record_id = p_id;
  if found then
    if saved_revision is distinct from p_expected_revision then raise exception 'Record revision conflict'; end if;
    return p_id;
  end if;

  perform mb_private.lock_record(p_id, p_expected_revision);

  -- Library PDFs remain in the library even if an older record also had a direct attachment.
  select coalesce(array_agg(f.id order by f.id), '{}') into attachments
    from public.mb_files f
    where f.user_id = caller and f.record_id = p_id and f.state <> 'deleted'
      and not exists (select 1 from public.mb_documents d where (d.user_id, d.file_id) = (f.user_id, f.id));
  update public.mb_files f set record_id = null, original_filename = null,
    attachment_role = null, attachment_position = null
    where f.user_id = caller and f.record_id = p_id;
  foreach attachment_id in array attachments loop
    perform public.mb_begin_file_delete(attachment_id);
  end loop;

  -- Keep Pattern ratings and schedules, but remove the deleted example's saved evidence.
  update public.mb_review_attempts a set material = jsonb_build_object('record_deleted', true),
    input = a.input - 'answer' - 'assessment' - 'example_id' - 'example_revision' - 'example_record_revision'
    where a.user_id = caller and a.kind = 'pattern' and (
      a.material->>'record_id' = p_id::text or exists (
        select 1 from public.mb_occurrences o where o.user_id = caller and o.record_id = p_id
          and o.id::text = a.input->>'example_id'
      )
    );
  delete from public.mb_review_attempts a using public.mb_occurrences o
    where (a.user_id, a.target_id) = (o.user_id, o.id) and a.kind = 'occurrence'
      and o.user_id = caller and o.record_id = p_id;

  delete from public.mb_source_conflicts n where n.user_id = caller and n.record_id = p_id;
  delete from public.mb_records r where r.user_id = caller and r.id = p_id;
  insert into mb_private.deleted_records (user_id, record_id, revision, file_ids)
    values (caller, p_id, p_expected_revision, attachments);
  return p_id;
end
$$;

create function public.mb_deleted_record_files()
returns table (id uuid) language sql stable security definer set search_path = '' as $$
  select f.id from mb_private.deleted_records d cross join lateral unnest(d.file_ids) x(file_id)
    join public.mb_files f on (f.user_id, f.id) = (d.user_id, x.file_id)
  where d.user_id = (select auth.uid()) and f.state = 'deleting'
  order by f.created_at, f.id
$$;

revoke all on function mb_private.reject_deleted_record_reuse(), public.mb_delete_record(uuid, integer),
  public.mb_deleted_record_files() from public, anon, authenticated, service_role;
grant execute on function public.mb_delete_record(uuid, integer), public.mb_deleted_record_files() to authenticated;

notify pgrst, 'reload schema';
commit;
