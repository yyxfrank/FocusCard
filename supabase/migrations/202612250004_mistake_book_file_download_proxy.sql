begin;

-- Only the deletion lifecycle needs SELECT through the user Storage API.
alter policy mb_objects_select_guard on storage.objects
  using (bucket_id <> 'mistake-book' or (
    storage.allow_only_operation('object.delete_many')
    and owner_id = (select auth.uid()::text)
    and exists (
      select 1 from public.mb_files f
      where f.user_id = (select auth.uid()) and f.object_key = storage.objects.name
        and f.state = 'deleting'
    )
  ));

-- Use the caller's JWT for this POST RPC. One primary snapshot authorizes
-- one request. No transaction or lock spans the subsequent byte transfer.
create function public.mb_resolve_file_download(p_id uuid)
returns table (object_key text, media_type text, expected_bytes bigint)
language sql volatile security definer set search_path = '' as $$
  select f.object_key, f.media_type, f.expected_bytes
  from public.mb_files f
  join storage.objects o on o.bucket_id = 'mistake-book' and o.name = f.object_key
    and o.owner_id = f.user_id::text
  where f.user_id = auth.uid() and f.id = p_id and f.state = 'ready'
    and o.metadata->'size' = to_jsonb(f.expected_bytes)
    and o.metadata->>'mimetype' = f.media_type
    and coalesce(o.metadata->>'contentEncoding', 'identity') = 'identity'
$$;

revoke all on function public.mb_resolve_file_download(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mb_resolve_file_download(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
