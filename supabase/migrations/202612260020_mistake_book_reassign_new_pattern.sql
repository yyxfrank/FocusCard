begin;

-- Atomic creation of a new Pattern while reassigning an occurrence's membership.
create function mb_private.create_and_reassign_occurrence_pattern(
  p_occurrence_id uuid, p_expected_revision integer, p_title text
) returns public.mb_occurrences language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  occurrence public.mb_occurrences;
  previous_pattern uuid;
  title text := nullif(mb_private.trim_whitespace(p_title), '');
  new_pattern uuid := gen_random_uuid();
begin
  if p_occurrence_id is null or p_expected_revision is null or title is null then
    raise exception 'Occurrence, revision and Pattern title are required' using errcode = '22023';
  end if;
  if char_length(title) > 180 then
    raise exception 'Pattern title is too long' using errcode = '22023';
  end if;
  select o.* into occurrence from public.mb_occurrences o
    join public.mb_records r on (r.user_id, r.id) = (o.user_id, o.record_id)
    where o.user_id = owner_id and o.id = p_occurrence_id and r.published_at is not null
    for update of o;
  if not found then raise exception 'Occurrence unavailable' using errcode = 'P0002'; end if;
  if occurrence.revision is distinct from p_expected_revision then
    raise exception 'Occurrence revision conflict';
  end if;
  if occurrence.confirmed_at is null or occurrence.voided_at is not null then
    raise exception 'Only confirmed mistake instances can change Pattern membership' using errcode = '22023';
  end if;
  previous_pattern := occurrence.pattern_id;
  insert into public.mb_patterns (id, user_id, title) values (new_pattern, owner_id, title);
  update public.mb_occurrences o set pattern_id = new_pattern, membership_voided_at = null
    where o.user_id = owner_id and o.id = occurrence.id returning * into occurrence;
  insert into public.mb_pattern_membership_history
    (user_id, occurrence_id, action, previous_pattern_id, new_pattern_id)
    values (owner_id, occurrence.id, 'reassign', previous_pattern, new_pattern);
  return occurrence;
end $$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.create_and_reassign_occurrence_pattern(uuid, integer, text) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create function public.mb_create_and_reassign_occurrence_pattern(
  p_occurrence_id uuid, p_expected_revision integer, p_title text
) returns public.mb_occurrences language sql security invoker set search_path = '' as $$
  select mb_private.create_and_reassign_occurrence_pattern(p_occurrence_id, p_expected_revision, p_title)
$$;

revoke all on function
  mb_private.create_and_reassign_occurrence_pattern(uuid, integer, text),
  public.mb_create_and_reassign_occurrence_pattern(uuid, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.create_and_reassign_occurrence_pattern(uuid, integer, text),
  public.mb_create_and_reassign_occurrence_pattern(uuid, integer, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
