begin;

alter table public.mb_records add column original_work_md text;
grant update (original_work_md) on public.mb_records to mb_record_writer;
alter table public.mb_files drop constraint mb_files_attachment_role_check,
  add constraint mb_files_attachment_role_check
    check (attachment_role in ('question', 'attempt', 'context', 'solution'));

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create function mb_private.save_record_draft(p_id uuid, p_expected_revision integer,
  p_question_source text, p_question_md text, p_corrected_solution_md text, p_original_work_md text)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records := mb_private.lock_record(p_id, p_expected_revision);
begin
  update public.mb_records set question_source = p_question_source, question_md = p_question_md,
    corrected_solution_md = p_corrected_solution_md, original_work_md = p_original_work_md
    where user_id = item.user_id and id = item.id returning * into strict item;
  return item;
end $$;
alter function mb_private.save_record_draft(uuid, integer, text, text, text, text) owner to mb_record_writer;

create function public.mb_save_record_draft(p_id uuid, p_expected_revision integer,
  p_question_source text, p_question_md text, p_corrected_solution_md text, p_original_work_md text)
returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.save_record_draft(p_id, p_expected_revision, p_question_source, p_question_md,
    p_corrected_solution_md, p_original_work_md)
$$;

create or replace function mb_private.prepare_record_image()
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
  select j.value->>'role' into new.attachment_role
  from public.mb_records r cross join lateral jsonb_array_elements(r.capture_images) j(value)
  where r.user_id = new.user_id and r.id = new.record_id and (j.value->>'id')::uuid = new.id;
  new.attachment_role := coalesce(new.attachment_role, 'question');
  return new;
end $$;

create or replace function mb_private.edit_record_image(p_id uuid, p_role text, p_neighbor uuid, p_direction integer)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  image public.mb_files := mb_private.lock_file(p_id);
  neighbor public.mb_files;
begin
  if image.record_id is null or image.purpose <> 'record_image' or image.state <> 'ready' then
    raise exception 'Image not found' using errcode = 'P0002';
  end if;
  if p_neighbor is null then
    if p_role is null or p_role not in ('question', 'attempt', 'context', 'solution') or p_direction is not null then
      raise exception 'Invalid image role' using errcode = '22023';
    end if;
    update public.mb_files set attachment_role = p_role where user_id = image.user_id and id = image.id returning * into image;
  else
    if p_role is not null or p_direction is null or p_direction not in (-1, 1) then
      raise exception 'Invalid image move' using errcode = '22023';
    end if;
    select f.* into neighbor from public.mb_files f
      where f.user_id = image.user_id and f.record_id = image.record_id and f.state = 'ready'
        and f.attachment_role = image.attachment_role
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

create or replace function mb_private.move_record_image(p_id uuid, p_target uuid, p_after boolean)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  image public.mb_files := mb_private.lock_file(p_id);
  target_position bigint;
begin
  if p_target is null or p_target = p_id or p_after is null then
    raise exception 'Invalid image destination' using errcode = '22023';
  end if;
  if image.record_id is null or image.attachment_position is null or image.state <> 'ready' then
    raise exception 'Image not found' using errcode = 'P0002';
  end if;

  select f.attachment_position into target_position from public.mb_files f
    where f.user_id = image.user_id and f.record_id = image.record_id and f.id = p_target
      and f.state = 'ready' and f.attachment_role = image.attachment_role and f.attachment_position is not null;
  if not found then raise exception 'Image not found' using errcode = 'P0002'; end if;

  -- Reuse the ready positions in the affected interval. Pending uploads keep
  -- their reserved positions, and dropping next to the same target is repeatable.
  with positions as (
    select f.id, f.attachment_position,
      row_number() over (order by f.attachment_position) as original_order,
      row_number() over (order by
        case when f.id = image.id then target_position else f.attachment_position end,
        case when f.id <> image.id then 0 when p_after then 1 else -1 end) as new_order
    from public.mb_files f
    where f.user_id = image.user_id and f.record_id = image.record_id and f.state = 'ready' and f.attachment_role = image.attachment_role
      and f.attachment_position between least(image.attachment_position, target_position)
        and greatest(image.attachment_position, target_position)
  )
  update public.mb_files f set attachment_position = slot.attachment_position
    from positions moved join positions slot on slot.original_order = moved.new_order
    where f.user_id = image.user_id and f.id = moved.id and moved.original_order <> moved.new_order;

  select f.* into strict image from public.mb_files f where f.user_id = image.user_id and f.id = p_id;
  return image;
end $$;

create or replace function mb_private.create_image_capture(p_id uuid, p_images jsonb, p_captured_text text)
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

  if exists (select 1 from jsonb_array_elements(p_images) j(value)
    where coalesce(j.value->>'role', 'question') not in ('question', 'attempt', 'solution')) then
    raise exception 'Invalid capture image role' using errcode = '22023';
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

revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create or replace function public.mb_record_attachments(p_record_id uuid)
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
      i.created_at, null::timestamptz, 'awaiting_reservation', coalesce(j.value->>'role', 'question'), i.attachment_position
    from public.mb_image_intents i
    join public.mb_records r on (r.user_id, r.id) = (i.user_id, i.record_id)
    left join lateral jsonb_array_elements(r.capture_images) j(value) on (j.value->>'id')::uuid = i.id
    where i.user_id = auth.uid() and (p_record_id is null or i.record_id = p_record_id)
  ) a order by a.attachment_position nulls last, a.created_at, a.id
$$;

-- The reservation and evidence association commit together.
create function public.mb_reserve_record_attachment(p_id uuid, p_record_id uuid, p_original_filename text,
  p_media_type text, p_expected_bytes bigint, p_attachment_role text)
returns public.mb_files language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  existing_role text;
  reserved boolean;
  file public.mb_files;
begin
  if p_attachment_role is null or p_attachment_role not in ('question', 'attempt', 'solution')
    or p_media_type is null or p_media_type not in ('image/png', 'image/jpeg', 'image/webp') then
    raise exception 'Invalid evidence attachment' using errcode = '22023';
  end if;
  select f.attachment_role into existing_role from public.mb_files f where f.user_id = caller and f.id = p_id;
  reserved := found;
  if not reserved then
    select coalesce(j.value->>'role', 'question') into existing_role
      from public.mb_records r cross join lateral jsonb_array_elements(r.capture_images) j(value)
      where r.user_id = caller and r.id = p_record_id and (j.value->>'id')::uuid = p_id;
  end if;
  if (reserved or existing_role is not null) and existing_role is distinct from p_attachment_role then
    raise exception 'File ID was already used in a different evidence section' using errcode = '23505';
  end if;
  file := public.mb_reserve_record_attachment(p_id, p_record_id, p_original_filename, p_media_type, p_expected_bytes);
  if file.attachment_role is distinct from p_attachment_role then
    update public.mb_files f set attachment_role = p_attachment_role
      where f.user_id = caller and f.id = p_id returning * into strict file;
  end if;
  return file;
end $$;

-- Capture the initial evidence text atomically with the existing record
-- creation path. A replay must preserve edits made since the capture.
create function public.mb_capture_with_evidence(p_id uuid, p_captured_text text, p_images jsonb,
  p_original_work_md text, p_corrected_solution_md text)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := mb_private.lock_file_owner();
  item public.mb_records;
  already_exists boolean;
begin
  if jsonb_typeof(p_images) is distinct from 'array' then
    raise exception 'Capture images must be an array' using errcode = '22023';
  end if;
  select exists (select 1 from public.mb_records r where r.user_id = caller and r.id = p_id) into already_exists;
  if jsonb_array_length(p_images) = 0 then
    item := public.mb_create_record(p_id, p_captured_text);
  else
    item := public.mb_create_image_capture(p_id, p_images, p_captured_text);
  end if;
  if not already_exists then
    update public.mb_records set original_work_md = p_original_work_md, corrected_solution_md = p_corrected_solution_md
      where user_id = caller and id = p_id returning * into strict item;
  end if;
  return item;
end $$;

create or replace function public.mb_review_queue(p_kind text, p_course uuid, p_practice boolean,
  p_session uuid, p_text text default '', p_after_due timestamptz default null, p_after_target uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with targets as materialized (
    select t.*, coalesce(s.revision, 0) as schedule_revision,
      coalesce(s.mastery, case when t.kind = 'pattern' then 'diagnosed' end) as mastery,
      coalesce(s.due_at, t.initial_due) as due_at
    from mb_private.reviewable_targets t
    left join public.mb_review_targets s using (user_id, kind, target_id)
    where t.user_id = (select auth.uid()) and t.kind = p_kind
      and t.course_id is not distinct from p_course and s.paused_remaining is null
      and (p_practice or coalesce(s.due_at, t.initial_due) <= statement_timestamp())
  ), prompts as (
    select t.*, p.title, p.shared_cause, p.rule, o.id as example_id, o.revision as example_revision,
      r.revision as example_record_revision, r.id as record_id, r.question_md, r.question_source,
      r.captured_text, r.image_capture_number,
      case when o.id is not null then jsonb_build_object('wrong_step', o.wrong_step, 'evidence', o.evidence,
        'category', o.category, 'cause', o.cause, 'correction', o.correction,
        'rule_trigger', o.rule_trigger, 'rule_action', o.rule_action, 'rule_verification', o.rule_verification)
      end as diagnosis
    from targets t
    left join public.mb_patterns p on p.user_id = t.user_id and p.id = t.target_id and t.kind = 'pattern'
    join lateral (
      select e.* from public.mb_occurrences e
      where e.user_id = t.user_id and (case when t.kind = 'pattern'
        then e.pattern_id = t.target_id and e.confirmed_at is not null and e.voided_at is null and e.membership_voided_at is null
        else e.id = t.target_id end)
      order by case when t.kind = 'pattern' then hashtextextended(e.id::text || p_session::text, 0) end, e.id
      limit 1
    ) o on true
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    where coalesce(btrim(p_text), '') = ''
      or strpos(lower(concat_ws(' ', p.title, r.question_md, r.question_source, r.captured_text)), lower(btrim(p_text))) > 0
  ), selected as (
    select * from prompts
    where p_after_due is null or (due_at, target_id) > (p_after_due, p_after_target)
    order by due_at, target_id limit case when p_practice then 51 else 50 end
  )
  select coalesce(jsonb_agg((to_jsonb(item) - 'user_id' - 'initial_due') || jsonb_build_object('sources', coalesce((
    select jsonb_agg(jsonb_build_object('title', d.title, 'page', s.page, 'question', s.question) order by d.title, s.page, s.question)
    from public.mb_occurrence_sources s
    join public.mb_documents d on (d.user_id, d.id) = (s.user_id, s.document_id)
    where s.user_id = item.user_id and s.occurrence_id = item.example_id
  ), '[]'::jsonb)) order by item.due_at, item.target_id), '[]'::jsonb)
  from selected item
$$;

create function public.mb_review_evidence(p_example_id uuid, p_section text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('text', case p_section when 'attempt' then r.original_work_md
      when 'answer' then r.corrected_solution_md end,
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.attachment_position)
      from public.mb_record_attachments(r.id) f where f.state = 'ready'
        and (f.attachment_role = p_section or (p_section = 'answer' and f.attachment_role in ('solution', 'context')))
    ), '[]'::jsonb))
  from public.mb_occurrences o
  join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
  where o.user_id = (select auth.uid()) and o.id = p_example_id and o.confirmed_at is not null
    and o.voided_at is null and r.published_at is not null and p_section in ('question', 'attempt', 'answer')
$$;

revoke all on function mb_private.save_record_draft(uuid, integer, text, text, text, text),
  public.mb_save_record_draft(uuid, integer, text, text, text, text),
  public.mb_reserve_record_attachment(uuid, uuid, text, text, bigint, text),
  public.mb_capture_with_evidence(uuid, text, jsonb, text, text), public.mb_review_evidence(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function mb_private.save_record_draft(uuid, integer, text, text, text, text),
  public.mb_save_record_draft(uuid, integer, text, text, text, text),
  public.mb_reserve_record_attachment(uuid, uuid, text, text, bigint, text),
  public.mb_capture_with_evidence(uuid, text, jsonb, text, text), public.mb_review_evidence(uuid, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
