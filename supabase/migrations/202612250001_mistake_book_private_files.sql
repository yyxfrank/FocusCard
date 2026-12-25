begin;

-- Provision the bucket through the Storage API. A missing settings row keeps
-- reservations and uploads disabled until the environment is verified.
create table mb_private.file_settings (
  singleton boolean primary key default true check (singleton),
  quota_bytes bigint not null check (quota_bytes > 0),
  max_pending integer not null check (max_pending between 1 and 50),
  drain_seconds integer not null check (drain_seconds > 0)
);
revoke all on mb_private.file_settings from public, anon, authenticated, service_role;

create table public.mb_files (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  primary key (user_id, id),
  purpose text not null check (purpose in ('record_image', 'library_document')),
  media_type text not null check (media_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  object_key text generated always as (
    user_id::text || '/' || id::text || '/original.' ||
    case media_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg'
      when 'image/webp' then 'webp' when 'application/pdf' then 'pdf' end
  ) stored unique,
  expected_bytes bigint not null check (
    expected_bytes between 1 and case media_type when 'application/pdf' then 31457280 else 10485760 end
  ),
  state text not null default 'pending' check (state in ('pending', 'ready', 'deleting', 'deleted')),
  charged_bytes bigint not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  delete_after timestamptz,
  check (purpose = 'library_document' or media_type <> 'application/pdf'),
  check ((state in ('deleting', 'deleted')) = (delete_after is not null)),
  check (case state when 'ready' then charged_bytes = expected_bytes
    when 'deleted' then charged_bytes = 0 else charged_bytes >= expected_bytes end)
);

create index mb_files_recovery on public.mb_files (user_id, created_at, id)
  where state in ('pending', 'deleting');
create index mb_files_quota on public.mb_files (user_id)
  where state <> 'deleted';

alter table public.mb_files enable row level security;
revoke all on public.mb_files from public, anon, authenticated, service_role;
grant select on public.mb_files to authenticated;
create policy mb_files_owner on public.mb_files for select to authenticated
  using (user_id = (select auth.uid()));

-- Storage metadata is read-only here. Project-wide limits and total capacity
-- are verified separately in staging. A higher bucket cap is not a valid
-- configuration because it would invalidate existing conservative holds.
create function mb_private.file_bucket_limit()
returns bigint language sql stable security definer set search_path = '' as $$
  select b.file_size_limit
  from storage.buckets b
  where b.id = 'mistake-book' and not b.public
    and b.file_size_limit between 1 and 31457280
    and b.allowed_mime_types @> array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
    and b.allowed_mime_types <@ array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
    and coalesce(to_jsonb(b)->>'versioning_status', 'DISABLED') = 'DISABLED'
    and exists (select 1 from mb_private.file_settings)
$$;

create function mb_private.lock_file_owner()
returns uuid language plpgsql set search_path = '' as $$
declare
  owner_id uuid := mb_private.request_user_id();
begin
  if owner_id is null then
    raise exception 'Sign in to manage files' using errcode = '42501';
  end if;
  -- All quota mutations serialize before reading current usage.
  perform pg_advisory_xact_lock(hashtextextended('mb-files/' || owner_id::text, 0));
  return owner_id;
end;
$$;

create function mb_private.lock_file(p_id uuid)
returns public.mb_files language plpgsql set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  file public.mb_files;
begin
  select * into file from public.mb_files where user_id = caller and id = p_id for update;
  if not found then
    raise exception 'File not found' using errcode = 'P0002';
  end if;
  return file;
end;
$$;

create function public.mb_reserve_file(p_id uuid, p_purpose text, p_media_type text, p_expected_bytes bigint)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  file public.mb_files;
  settings mb_private.file_settings;
  bucket_limit bigint;
  usage_bytes numeric;
  outstanding bigint;
begin
  if p_id is null or p_purpose is null or p_media_type is null or p_expected_bytes is null then
    raise exception 'File ID, purpose, type and size are required' using errcode = '22023';
  end if;

  select * into file from public.mb_files where user_id = caller and id = p_id;
  if found then
    if (file.purpose, file.media_type, file.expected_bytes) is distinct from
       (p_purpose, p_media_type, p_expected_bytes) then
      raise exception 'File ID was already used for different input' using errcode = '23505';
    end if;
    return file;
  end if;

  bucket_limit := mb_private.file_bucket_limit();
  if bucket_limit is null then
    raise exception 'Mistake Book storage is unavailable' using errcode = '55000';
  end if;

  if p_purpose not in ('record_image', 'library_document')
    or p_media_type not in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')
    or (p_purpose = 'record_image' and p_media_type = 'application/pdf')
    or p_expected_bytes not between 1 and least(bucket_limit,
      case p_media_type when 'application/pdf' then 31457280 else 10485760 end) then
    raise exception 'Unsupported file type or size' using errcode = '22023';
  end if;

  select * into strict settings from mb_private.file_settings;
  select coalesce(sum(charged_bytes), 0), count(*) filter (where state in ('pending', 'deleting'))
    into usage_bytes, outstanding
    from public.mb_files where user_id = caller and state <> 'deleted';
  if outstanding >= settings.max_pending or usage_bytes + bucket_limit > settings.quota_bytes then
    raise exception 'Mistake Book file quota exceeded' using errcode = '54000';
  end if;

  insert into public.mb_files (user_id, id, purpose, media_type, expected_bytes, charged_bytes)
    values (caller, p_id, p_purpose, p_media_type, p_expected_bytes, bucket_limit)
    returning * into file;
  return file;
end;
$$;

create function public.mb_finalize_file(p_id uuid)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  file public.mb_files := mb_private.lock_file(p_id);
  stored_owner text;
  stored_metadata jsonb;
  quota bigint;
  other_charges numeric;
  bucket_limit bigint;
begin
  if file.state = 'ready' then
    return file;
  end if;
  if file.state <> 'pending' then
    raise exception 'File is no longer pending' using errcode = '55000';
  end if;

  select o.owner_id, o.metadata into stored_owner, stored_metadata
  from storage.objects o
  where o.bucket_id = 'mistake-book' and o.name = file.object_key;
  if not found then
    return file; -- No committed upload yet. Keep the reservation for a retry.
  end if;

  bucket_limit := mb_private.file_bucket_limit();
  if bucket_limit is null or file.expected_bytes > bucket_limit
    or stored_owner is distinct from file.user_id::text
    or stored_metadata->'size' is distinct from to_jsonb(file.expected_bytes)
    or stored_metadata->>'mimetype' is distinct from file.media_type
    or coalesce(stored_metadata->>'contentEncoding', 'identity') <> 'identity' then
    raise exception 'Stored object does not match the file reservation' using errcode = '22023';
  end if;

  select quota_bytes into strict quota from mb_private.file_settings;
  select coalesce(sum(charged_bytes), 0) into other_charges from public.mb_files
    where user_id = file.user_id and id <> file.id and state <> 'deleted';
  if other_charges + file.expected_bytes > quota then
    raise exception 'Mistake Book file quota exceeded' using errcode = '54000';
  end if;

  update public.mb_files set state = 'ready', charged_bytes = expected_bytes
    where user_id = file.user_id and id = file.id returning * into file;
  return file;
end;
$$;

create function public.mb_begin_file_delete(p_id uuid)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  file public.mb_files := mb_private.lock_file(p_id);
  drain integer;
begin
  if file.state in ('deleting', 'deleted') then
    return file;
  end if;
  select drain_seconds into drain from mb_private.file_settings;
  if drain is null then
    raise exception 'Mistake Book file cleanup is unavailable' using errcode = '55000';
  end if;

  -- A committed transition closes the upload policy. A staging-verified
  -- drain interval allows pre-authorized requests and their cleanup to finish.
  update public.mb_files set state = 'deleting',
    delete_after = clock_timestamp() + make_interval(secs => drain)
    where user_id = file.user_id and id = file.id returning * into file;
  return file;
end;
$$;

create function public.mb_finish_file_delete(p_id uuid)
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
  if clock_timestamp() < file.delete_after or exists (
    select 1 from storage.objects o where o.bucket_id = 'mistake-book' and o.name = file.object_key
  ) then
    return file; -- An in-flight upload or remaining object still holds quota.
  end if;

  update public.mb_files set state = 'deleted', charged_bytes = 0
    where user_id = file.user_id and id = file.id returning * into file;
  return file;
end;
$$;

revoke all on function mb_private.file_bucket_limit(), mb_private.lock_file_owner(),
  mb_private.lock_file(uuid), public.mb_reserve_file(uuid, text, text, bigint),
  public.mb_finalize_file(uuid), public.mb_begin_file_delete(uuid),
  public.mb_finish_file_delete(uuid) from public, anon, authenticated, service_role;
grant execute on function mb_private.file_bucket_limit(), public.mb_reserve_file(uuid, text, text, bigint),
  public.mb_finalize_file(uuid), public.mb_begin_file_delete(uuid),
  public.mb_finish_file_delete(uuid) to authenticated;

-- Restrictive policies also constrain existing permissive Storage policies
-- that may apply to multiple buckets. Keep their behavior for other buckets.
create policy mb_bucket_protect on storage.buckets as restrictive for all to anon, authenticated
  using (id <> 'mistake-book') with check (id <> 'mistake-book');

create policy mb_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'mistake-book');
create policy mb_objects_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'mistake-book' or (
    storage.allow_only_operation('object.upload')
    and owner_id = (select auth.uid()::text)
    and exists (
      select 1 from public.mb_files f
      where f.object_key = name and f.user_id = (select auth.uid())
        and f.state = 'pending' and f.expires_at > statement_timestamp()
        and (select mb_private.file_bucket_limit()) <= f.charged_bytes
        and metadata->>'mimetype' = f.media_type
        and coalesce(metadata->>'contentEncoding', 'identity') = 'identity'
        and (not (metadata ? 'size') or metadata->'size' = to_jsonb(f.expected_bytes))
    )
  ));

create policy mb_objects_select on storage.objects for select to authenticated
  using (bucket_id = 'mistake-book');
create policy mb_objects_select_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'mistake-book' or (
    owner_id = (select auth.uid()::text) and exists (
      select 1 from public.mb_files f
      where f.object_key = name and f.user_id = (select auth.uid())
        and (
          (f.state = 'ready' and storage.allow_only_operation('object.get_authenticated'))
          or (f.state = 'deleting' and f.delete_after <= statement_timestamp()
            and storage.allow_only_operation('object.delete_many'))
        )
    )
  ));

create policy mb_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'mistake-book');
create policy mb_objects_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'mistake-book' or (
    storage.allow_only_operation('object.delete_many') and owner_id = (select auth.uid()::text)
    and exists (
      select 1 from public.mb_files f
      where f.object_key = name and f.user_id = (select auth.uid())
        and f.state = 'deleting' and f.delete_after <= statement_timestamp()
    )
  ));

create policy mb_objects_no_update on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'mistake-book') with check (bucket_id <> 'mistake-book');
create policy mb_objects_no_anon on storage.objects as restrictive for all to anon
  using (bucket_id <> 'mistake-book') with check (bucket_id <> 'mistake-book');

notify pgrst, 'reload schema';
commit;
