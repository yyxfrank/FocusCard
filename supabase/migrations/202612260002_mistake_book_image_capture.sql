begin;

alter table public.mb_records
  drop constraint mb_records_text_publication,
  add column capture_images jsonb;

alter table public.mb_files
  add column attachment_role text check (attachment_role in ('question', 'attempt', 'context')),
  add column attachment_position bigint check (attachment_position > 0);

with ordered as (
  select user_id, id, row_number() over (partition by user_id, record_id order by created_at, id) as position
  from public.mb_files where record_id is not null and purpose = 'record_image'
)
update public.mb_files f set attachment_role = 'question', attachment_position = o.position
from ordered o where (f.user_id, f.id) = (o.user_id, o.id);

alter table public.mb_files add constraint mb_files_image_metadata check (
  (record_id is not null and purpose = 'record_image') = (attachment_role is not null)
  and (attachment_role is null) = (attachment_position is null)
);

create index mb_files_ready_record_images on public.mb_files (user_id, record_id)
  where purpose = 'record_image' and state = 'ready' and record_id is not null;

-- Mixed captures can commit original text and the intended attachments even
-- when an upload cannot yet obtain a Storage reservation.
create table public.mb_image_intents (
  user_id uuid not null,
  id uuid not null,
  record_id uuid not null,
  original_filename text not null check (char_length(original_filename) between 1 and 255
    and btrim(original_filename) <> '' and original_filename !~ '[[:cntrl:]/]' and strpos(original_filename, chr(92)) = 0),
  media_type text not null check (media_type in ('image/png', 'image/jpeg', 'image/webp')),
  expected_bytes bigint not null check (expected_bytes between 1 and 10485760),
  attachment_position bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, record_id) references public.mb_records (user_id, id) on delete cascade
);
create index mb_image_intents_record on public.mb_image_intents (user_id, record_id, attachment_position);
alter table public.mb_image_intents enable row level security;
revoke all on public.mb_image_intents from public, anon, authenticated, service_role;
grant select on public.mb_image_intents to authenticated, mb_record_writer;
grant insert, delete on public.mb_image_intents to mb_record_writer;
create policy mb_image_intents_read on public.mb_image_intents for select to authenticated, mb_record_writer
  using (user_id = (select auth.uid()));
create policy mb_image_intents_create on public.mb_image_intents for insert to mb_record_writer
  with check (user_id = (select auth.uid()));
create policy mb_image_intents_cancel on public.mb_image_intents for delete to mb_record_writer
  using (user_id = (select auth.uid()));

create or replace function mb_private.guard_record()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.workflow <> 'inbox' then raise exception 'Captures start in Inbox'; end if;
    if new.captured_text is null and new.published_at is not null then
      raise exception 'Image capture must start unpublished';
    end if;
  else
    if (new.captured_text, new.captured_at, new.capture_note_digest, new.capture_images)
      is distinct from (old.captured_text, old.captured_at, old.capture_note_digest, old.capture_images) then
      raise exception 'Cannot change original capture';
    end if;
    if new.published_at is distinct from old.published_at and (
      old.published_at is not null or new.published_at is null or old.captured_text is not null
      or not exists (select 1 from public.mb_files f where f.user_id = old.user_id and f.record_id = old.id
        and f.purpose = 'record_image' and f.state = 'ready')
    ) then
      raise exception 'Cannot change capture publication';
    end if;
    if new.workflow is distinct from old.workflow then
      raise exception 'Invalid record workflow transition';
    end if;
    if old.workflow = 'inbox' and mb_private.trim_whitespace(new.original_reasoning_md) <> '' then
      new.workflow := 'analysing';
    end if;
  end if;
  return new;
end $$;

-- Reservations already serialize per owner. Assign the next position when an
-- existing reservation is first bound to an image attachment.
create function mb_private.prepare_record_image()
returns trigger language plpgsql set search_path = '' as $$
declare
  intended public.mb_image_intents;
begin
  delete from public.mb_image_intents i where i.user_id = new.user_id and i.id = new.id returning * into intended;
  if found then
    if (intended.record_id, intended.original_filename, intended.media_type, intended.expected_bytes)
      is distinct from (new.record_id, new.original_filename, new.media_type, new.expected_bytes) then
      raise exception 'File ID was already used for a different capture image' using errcode = '23505';
    end if;
    new.attachment_position := intended.attachment_position;
  else
    if exists (select 1 from public.mb_records r cross join lateral jsonb_array_elements(r.capture_images) j(value)
      where r.user_id = new.user_id and r.id = new.record_id and r.captured_text is not null
        and (j.value->>'id')::uuid = new.id) then
      raise exception 'Image upload was cancelled' using errcode = '55000';
    end if;
    select coalesce(max(position), 0) + 1 into new.attachment_position from (
      select f.attachment_position as position from public.mb_files f
        where f.user_id = new.user_id and f.record_id = new.record_id and f.state <> 'deleted'
      union all
      select i.attachment_position from public.mb_image_intents i where i.user_id = new.user_id and i.record_id = new.record_id
    ) as positions;
  end if;
  new.attachment_role := 'question';
  return new;
end $$;

create trigger mb_prepare_record_image before update of record_id on public.mb_files
  for each row when (old.record_id is null and new.record_id is not null and new.purpose = 'record_image')
  execute function mb_private.prepare_record_image();

-- Keep the parent ahead of the attachment in the application lock order.
create or replace function mb_private.lock_file(p_id uuid)
returns public.mb_files language plpgsql set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  parent_id uuid;
  file public.mb_files;
begin
  select f.record_id into parent_id from public.mb_files f where f.user_id = caller and f.id = p_id;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  if parent_id is not null then
    perform 1 from public.mb_records r where r.user_id = caller and r.id = parent_id for update;
  end if;
  select * into strict file from public.mb_files f where f.user_id = caller and f.id = p_id for update;
  return file;
end $$;

create function mb_private.guard_record_image_removal()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.mb_records r where r.user_id = old.user_id and r.id = old.record_id
      and r.captured_text is null and r.published_at is not null)
    and not exists (select 1 from public.mb_files f where f.user_id = old.user_id and f.record_id = old.record_id
      and f.id <> old.id and f.purpose = 'record_image' and f.state = 'ready') then
    raise exception 'An image-only record must keep one ready image' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger mb_guard_record_image_removal before update of state on public.mb_files
  for each row when (old.record_id is not null and old.purpose = 'record_image'
    and old.state = 'ready' and new.state <> 'ready')
  execute function mb_private.guard_record_image_removal();

create function mb_private.record_image_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  update public.mb_records r set published_at = coalesce(r.published_at, now())
    where r.user_id = new.user_id and r.id = new.record_id;
  return null;
end $$;

create trigger mb_record_image_changed after update of state on public.mb_files
  for each row when (new.record_id is not null and new.purpose = 'record_image'
    and (old.state = 'ready') <> (new.state = 'ready'))
  execute function mb_private.record_image_changed();

-- Image-only capture commits with its reservations. Mixed capture commits
-- with upload intents. Replay the original manifest after edits or deletions.
create function mb_private.create_image_capture(p_id uuid, p_images jsonb, p_captured_text text)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  captured text := case when mb_private.trim_whitespace(p_captured_text) <> '' then p_captured_text end;
  item public.mb_records;
  image record;
begin
  if p_id is null or jsonb_typeof(p_images) is distinct from 'array' then
    raise exception 'Image capture requires an ID and images' using errcode = '22023';
  end if;
  if jsonb_array_length(p_images) not between 1 and 50 then
    raise exception 'Choose between 1 and 50 images' using errcode = '22023';
  end if;
  if octet_length(p_images::text) > 81920 then
    raise exception 'Image capture metadata is too large' using errcode = '22023';
  end if;

  insert into public.mb_records (id, capture_images, captured_text, published_at)
    values (p_id, p_images, captured, case when captured is not null then now() end)
    on conflict (id) do nothing returning * into item;
  if not found then
    select * into item from public.mb_records r where r.user_id = caller and r.id = p_id for update;
    if not found or (item.capture_images, item.captured_text) is distinct from (p_images, captured) then
      raise exception 'Record ID conflict' using errcode = '23505';
    end if;
    return item;
  end if;

  if (select count(distinct (j.value->>'id')::uuid) from jsonb_array_elements(p_images) j(value)) <> jsonb_array_length(p_images) then
    raise exception 'Image IDs must be present and distinct' using errcode = '22023';
  end if;
  for image in select x.*, j.position from jsonb_array_elements(p_images) with ordinality j(value, position)
    cross join lateral jsonb_to_record(j.value) x(id uuid, filename text, media_type text, bytes bigint)
    order by j.position
  loop
    if image.media_type is null or image.media_type not in ('image/png', 'image/jpeg', 'image/webp') then
      raise exception 'Image capture requires raster images' using errcode = '22023';
    end if;
    if captured is null then
      perform public.mb_reserve_record_attachment(image.id, p_id, image.filename, image.media_type, image.bytes);
    else
      if exists (select 1 from public.mb_files f where f.user_id = caller and f.id = image.id) then
        raise exception 'File ID already exists' using errcode = '23505';
      end if;
      insert into public.mb_image_intents (user_id, id, record_id, original_filename, media_type, expected_bytes, attachment_position)
        values (caller, image.id, p_id, image.filename, image.media_type, image.bytes, image.position);
    end if;
  end loop;
  return item;
end $$;

create function public.mb_create_image_capture(p_id uuid, p_images jsonb, p_captured_text text default null)
returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.create_image_capture(p_id, p_images, p_captured_text)
$$;

create function public.mb_record_attachments(p_record_id uuid)
returns table (id uuid, record_id uuid, original_filename text, media_type text, expected_bytes bigint,
  created_at timestamptz, expires_at timestamptz, state text, attachment_role text, attachment_position bigint)
language sql stable security invoker set search_path = '' as $$
  select a.* from (
    select f.id, f.record_id, f.original_filename, f.media_type, f.expected_bytes,
      f.created_at, f.expires_at, f.state, f.attachment_role, f.attachment_position
    from public.mb_files f where f.user_id = auth.uid() and f.state <> 'deleted'
      and (f.record_id = p_record_id or (p_record_id is null and f.record_id is not null
        and f.purpose = 'record_image' and f.state in ('pending', 'deleting')))
    union all
    select i.id, i.record_id, i.original_filename, i.media_type, i.expected_bytes,
      i.created_at, null::timestamptz, 'awaiting_reservation', 'question', i.attachment_position
    from public.mb_image_intents i where i.user_id = auth.uid() and (p_record_id is null or i.record_id = p_record_id)
  ) a order by a.attachment_position nulls last, a.created_at, a.id
$$;

create function mb_private.cancel_image_intent(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
begin
  delete from public.mb_image_intents i where i.user_id = caller and i.id = p_id;
  return found;
end $$;

create function public.mb_cancel_image_intent(p_id uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select mb_private.cancel_image_intent(p_id)
$$;

create function mb_private.renew_record_image_reservation(p_id uuid)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  image public.mb_files := mb_private.lock_file(p_id);
  bucket_limit bigint;
begin
  if image.record_id is null or image.purpose <> 'record_image' or image.state <> 'pending' then
    raise exception 'Image reservation is no longer pending' using errcode = '55000';
  end if;
  if image.expires_at <= now() then
    bucket_limit := mb_private.file_bucket_limit();
    if bucket_limit is null or image.expected_bytes > bucket_limit or image.charged_bytes < bucket_limit then
      raise exception 'Storage limits prevent renewing this reservation' using errcode = '55000';
    end if;
    update public.mb_files f set expires_at = now() + interval '24 hours'
      where f.user_id = image.user_id and f.id = image.id returning * into image;
  end if;
  return image;
end $$;

create function public.mb_renew_record_image_reservation(p_id uuid)
returns public.mb_files language sql security invoker set search_path = '' as $$
  select mb_private.renew_record_image_reservation(p_id)
$$;

create function mb_private.edit_record_image(p_id uuid, p_role text, p_neighbor uuid, p_direction integer)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  image public.mb_files := mb_private.lock_file(p_id);
  neighbor public.mb_files;
begin
  if image.record_id is null or image.purpose <> 'record_image' or image.state <> 'ready' then
    raise exception 'Image not found' using errcode = 'P0002';
  end if;
  if p_neighbor is null then
    if p_role is null or p_role not in ('question', 'attempt', 'context') or p_direction is not null then
      raise exception 'Invalid image role' using errcode = '22023';
    end if;
    update public.mb_files set attachment_role = p_role where user_id = image.user_id and id = image.id returning * into image;
  else
    if p_role is not null or p_direction is null or p_direction not in (-1, 1) then
      raise exception 'Invalid image move' using errcode = '22023';
    end if;
    select f.* into neighbor from public.mb_files f
      where f.user_id = image.user_id and f.record_id = image.record_id and f.state = 'ready'
        and (f.attachment_position - image.attachment_position) * p_direction > 0
      order by (f.attachment_position - image.attachment_position) * p_direction limit 1 for update;
    -- Safe on retries and stale lists: only swap the intended adjacent pair.
    if neighbor.id is distinct from p_neighbor then return image; end if;
    update public.mb_files set attachment_position = image.attachment_position where user_id = neighbor.user_id and id = neighbor.id;
    update public.mb_files set attachment_position = neighbor.attachment_position
      where user_id = image.user_id and id = image.id returning * into image;
  end if;
  return image;
end $$;

create function public.mb_edit_record_image(p_id uuid, p_role text, p_neighbor uuid, p_direction integer)
returns public.mb_files language sql security invoker set search_path = '' as $$
  select mb_private.edit_record_image(p_id, p_role, p_neighbor, p_direction)
$$;

grant insert (capture_images) on public.mb_records to mb_record_writer;
grant select, update (attachment_role, attachment_position, expires_at) on public.mb_files to mb_record_writer;
create policy mb_files_record_writer_read on public.mb_files for select to mb_record_writer
  using (user_id = (select auth.uid()));
create policy mb_files_record_writer_edit on public.mb_files for update to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant execute on function mb_private.lock_file_owner(), mb_private.lock_file(uuid), mb_private.file_bucket_limit(),
  public.mb_reserve_record_attachment(uuid, uuid, text, text, bigint) to mb_record_writer;
grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.create_image_capture(uuid, jsonb, text) owner to mb_record_writer;
alter function mb_private.cancel_image_intent(uuid) owner to mb_record_writer;
alter function mb_private.renew_record_image_reservation(uuid) owner to mb_record_writer;
alter function mb_private.edit_record_image(uuid, text, uuid, integer) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function mb_private.prepare_record_image(), mb_private.guard_record_image_removal(),
  mb_private.record_image_changed(), mb_private.create_image_capture(uuid, jsonb, text), public.mb_create_image_capture(uuid, jsonb, text),
  public.mb_record_attachments(uuid), mb_private.cancel_image_intent(uuid), public.mb_cancel_image_intent(uuid),
  mb_private.renew_record_image_reservation(uuid), public.mb_renew_record_image_reservation(uuid),
  mb_private.edit_record_image(uuid, text, uuid, integer), public.mb_edit_record_image(uuid, text, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function mb_private.create_image_capture(uuid, jsonb, text), public.mb_create_image_capture(uuid, jsonb, text),
  public.mb_record_attachments(uuid), mb_private.cancel_image_intent(uuid), public.mb_cancel_image_intent(uuid),
  mb_private.renew_record_image_reservation(uuid), public.mb_renew_record_image_reservation(uuid),
  mb_private.edit_record_image(uuid, text, uuid, integer), public.mb_edit_record_image(uuid, text, uuid, integer)
  to authenticated;

notify pgrst, 'reload schema';
commit;
