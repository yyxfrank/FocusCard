begin;

create function mb_private.move_record_image(p_id uuid, p_target uuid, p_after boolean)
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
      and f.state = 'ready' and f.attachment_position is not null;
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
    where f.user_id = image.user_id and f.record_id = image.record_id and f.state = 'ready'
      and f.attachment_position between least(image.attachment_position, target_position)
        and greatest(image.attachment_position, target_position)
  )
  update public.mb_files f set attachment_position = slot.attachment_position
    from positions moved join positions slot on slot.original_order = moved.new_order
    where f.user_id = image.user_id and f.id = moved.id and moved.original_order <> moved.new_order;

  select f.* into strict image from public.mb_files f where f.user_id = image.user_id and f.id = p_id;
  return image;
end $$;

create function public.mb_move_record_image(p_id uuid, p_target uuid, p_after boolean)
returns public.mb_files language sql security invoker set search_path = '' as $$
  select mb_private.move_record_image(p_id, p_target, p_after)
$$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.move_record_image(uuid, uuid, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

revoke all on function mb_private.move_record_image(uuid, uuid, boolean), public.mb_move_record_image(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function mb_private.move_record_image(uuid, uuid, boolean), public.mb_move_record_image(uuid, uuid, boolean)
  to authenticated;

notify pgrst, 'reload schema';
commit;
