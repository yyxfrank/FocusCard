begin;

alter table public.mb_files
  add column record_id uuid,
  add column original_filename text,
  add constraint mb_files_record_owner_fk foreign key (user_id, record_id)
    references public.mb_records (user_id, id),
  add constraint mb_files_attachment_name check (
    (record_id is null and original_filename is null) or (
      record_id is not null and original_filename is not null
      and char_length(original_filename) between 1 and 255
      and btrim(original_filename) <> ''
      and original_filename !~ '[[:cntrl:]/]'
      and strpos(original_filename, chr(92)) = 0
    )
  );

create index mb_files_record_attachments on public.mb_files (user_id, record_id, created_at, id)
  where record_id is not null and state <> 'deleted';

create function public.mb_reserve_record_attachment(
  p_id uuid, p_record_id uuid, p_original_filename text, p_media_type text, p_expected_bytes bigint
) returns public.mb_files
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  file public.mb_files;
begin
  if not exists (select 1 from public.mb_records r where r.user_id = caller and r.id = p_record_id) then
    raise exception 'Record not found' using errcode = 'P0002';
  end if;
  if p_original_filename is null or char_length(p_original_filename) not between 1 and 255
    or btrim(p_original_filename) = '' or p_original_filename ~ '[[:cntrl:]/]'
    or strpos(p_original_filename, chr(92)) > 0 then
    raise exception 'Invalid attachment filename' using errcode = '22023';
  end if;

  select * into file from public.mb_files f where f.user_id = caller and f.id = p_id;
  if found then
    if (file.record_id, file.original_filename) is distinct from (p_record_id, p_original_filename) then
      raise exception 'File ID was already used for different input' using errcode = '23505';
    end if;
    return public.mb_reserve_file(p_id,
      case when p_media_type = 'application/pdf' then 'library_document' else 'record_image' end,
      p_media_type, p_expected_bytes);
  end if;

  perform public.mb_reserve_file(p_id,
    case when p_media_type = 'application/pdf' then 'library_document' else 'record_image' end,
    p_media_type, p_expected_bytes);
  update public.mb_files f set record_id = p_record_id, original_filename = p_original_filename
    where f.user_id = caller and f.id = p_id returning * into strict file;
  return file;
end;
$$;

revoke all on function public.mb_reserve_record_attachment(uuid, uuid, text, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_reserve_record_attachment(uuid, uuid, text, text, bigint) to authenticated;

notify pgrst, 'reload schema';
commit;
