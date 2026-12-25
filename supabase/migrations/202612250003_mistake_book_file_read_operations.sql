begin;

-- Hosted authenticated downloads check object metadata before serving bytes.
alter policy mb_objects_select_guard on storage.objects
  using (bucket_id <> 'mistake-book' or (
    owner_id = (select auth.uid()::text) and exists (
      select 1 from public.mb_files f
      where f.object_key = storage.objects.name and f.user_id = (select auth.uid())
        and (
          (f.state = 'ready' and storage.allow_any_operation(array[
            'storage.object.get_authenticated',
            'object.get_authenticated_info'
          ]))
          or (f.state = 'deleting' and storage.allow_only_operation('object.delete_many'))
        )
    )
  ));

commit;
