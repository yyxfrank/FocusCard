begin;

-- The definer is a non-owner subject to RLS, with no client role membership.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mb_record_writer') then
    create role mb_record_writer nologin noinherit nobypassrls;
  elsif exists (select 1 from pg_roles where rolname = 'mb_record_writer'
    and (rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb))
    or pg_has_role('anon', 'mb_record_writer', 'MEMBER')
    or pg_has_role('authenticated', 'mb_record_writer', 'MEMBER') then
    raise exception 'Unsafe mb_record_writer role';
  end if;
end $$;
grant usage on schema public to mb_record_writer;
grant usage on schema mb_private to mb_record_writer;
grant execute on function mb_private.trim_whitespace(text) to mb_record_writer;
grant select on public.mb_records to mb_record_writer;
grant insert (id, captured_text, note, capture_note_digest, published_at),
  update (note, observed_at, question_md, original_reasoning_md, source_text,
    kind, capture_reason, course_id, subject_id, topic_id, tags, archived_at)
  on public.mb_records to mb_record_writer;

-- Hosted Supabase permits executing auth.uid() but the migration role cannot
-- grant USAGE on auth. Bind the function at definition time, like the RLS
-- policies below. A quoted SQL body would resolve auth again as the writer.
create or replace function mb_private.request_user_id()
returns uuid language sql stable security invoker set search_path = ''
return auth.uid();
revoke all on function mb_private.request_user_id() from public, anon, authenticated, service_role;
grant execute on function mb_private.request_user_id() to mb_record_writer;

drop policy if exists mb_records_writer_read on public.mb_records;
create policy mb_records_writer_read on public.mb_records for select to mb_record_writer
  using (user_id = (select auth.uid()));
drop policy if exists mb_records_writer_create on public.mb_records;
create policy mb_records_writer_create on public.mb_records for insert to mb_record_writer
  with check (user_id = (select auth.uid()));
drop policy if exists mb_records_writer_edit on public.mb_records;
create policy mb_records_writer_edit on public.mb_records for update to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Only the definer can use this helper. A missing revision never matches.
create or replace function mb_private.lock_record(p_id uuid, p_expected_revision integer)
returns public.mb_records language plpgsql security invoker set search_path = '' as $$
declare
  item public.mb_records;
begin
  select * into item from public.mb_records
    where id = p_id and user_id = mb_private.request_user_id() and published_at is not null for update;
  if not found then raise exception 'Record not found'; end if;
  if item.revision is distinct from p_expected_revision then
    raise exception 'Record revision conflict';
  end if;
  return item;
end $$;
revoke all on function mb_private.lock_record(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function mb_private.lock_record(uuid, integer) to mb_record_writer;

-- Membership and CREATE are needed only while transferring function ownership.
grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create or replace function mb_private.create_record(p_id uuid, p_captured_text text, p_note text)
returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
  note_digest bytea;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  if p_id is null then raise exception 'Record ID required'; end if;
  if nullif(mb_private.trim_whitespace(p_captured_text), '') is null then
    raise exception 'Original capture text required';
  end if;
  note_digest := sha256(convert_to(p_note, 'UTF8'));
  insert into public.mb_records (id, captured_text, note, capture_note_digest, published_at)
    values (p_id, p_captured_text, p_note, note_digest, now())
    on conflict (id) do nothing returning * into item;
  if not found then
    -- A concurrent insert has settled. Never overwrite a later edit on retry.
    select * into item from public.mb_records
      where user_id = mb_private.request_user_id() and id = p_id for update;
    if not found or item.captured_text is distinct from p_captured_text
      or item.capture_note_digest is distinct from note_digest then
      raise exception 'Record ID conflict';
    end if;
  end if;
  return item;
end $$;

create or replace function mb_private.edit_record(
  p_id uuid, p_expected_revision integer, p_note text, p_observed_at timestamptz,
  p_question_md text, p_original_reasoning_md text, p_source_text text
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  update public.mb_records set note = p_note, observed_at = p_observed_at,
    question_md = p_question_md, original_reasoning_md = p_original_reasoning_md,
    source_text = p_source_text
    where user_id = mb_private.request_user_id() and id = p_id returning * into item;
  return item;
end $$;

create or replace function mb_private.classify_record(
  p_id uuid, p_expected_revision integer, p_kind text, p_capture_reason text,
  p_course_id uuid, p_subject_id uuid, p_topic_id uuid, p_tags text[]
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  update public.mb_records set kind = p_kind, capture_reason = p_capture_reason,
    course_id = p_course_id, subject_id = p_subject_id, topic_id = p_topic_id,
    tags = array(
      select distinct label from (
        select lower(mb_private.trim_whitespace(tag)) as label from unnest(p_tags) as tag
      ) normalized where label <> '' order by label
    )
    where user_id = mb_private.request_user_id() and id = p_id returning * into item;
  return item;
end $$;

create or replace function mb_private.set_record_archived(
  p_id uuid, p_expected_revision integer, p_archived boolean
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  if p_archived is null then raise exception 'Archive choice required'; end if;
  if (item.archived_at is not null) = p_archived then return item; end if;
  update public.mb_records set archived_at = case when p_archived then now() end
    where user_id = mb_private.request_user_id() and id = p_id returning * into item;
  return item;
end $$;

revoke all on function
  mb_private.create_record(uuid, text, text),
  mb_private.edit_record(uuid, integer, text, timestamptz, text, text, text),
  mb_private.classify_record(uuid, integer, text, text, uuid, uuid, uuid, text[]),
  mb_private.set_record_archived(uuid, integer, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.create_record(uuid, text, text),
  mb_private.edit_record(uuid, integer, text, timestamptz, text, text, text),
  mb_private.classify_record(uuid, integer, text, text, uuid, uuid, uuid, text[]),
  mb_private.set_record_archived(uuid, integer, boolean)
  to authenticated;

alter function mb_private.create_record(uuid, text, text) owner to mb_record_writer;
alter function mb_private.edit_record(uuid, integer, text, timestamptz, text, text, text) owner to mb_record_writer;
alter function mb_private.classify_record(uuid, integer, text, text, uuid, uuid, uuid, text[]) owner to mb_record_writer;
alter function mb_private.set_record_archived(uuid, integer, boolean) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create or replace function public.mb_create_record(p_id uuid, p_captured_text text, p_note text default null)
returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.create_record(p_id, p_captured_text, p_note)
$$;

create or replace function public.mb_edit_record(
  p_id uuid, p_expected_revision integer, p_note text, p_observed_at timestamptz,
  p_question_md text, p_original_reasoning_md text, p_source_text text
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.edit_record(p_id, p_expected_revision, p_note, p_observed_at,
    p_question_md, p_original_reasoning_md, p_source_text)
$$;

create or replace function public.mb_classify_record(
  p_id uuid, p_expected_revision integer, p_kind text, p_capture_reason text,
  p_course_id uuid, p_subject_id uuid, p_topic_id uuid, p_tags text[]
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.classify_record(p_id, p_expected_revision, p_kind, p_capture_reason,
    p_course_id, p_subject_id, p_topic_id, p_tags)
$$;

create or replace function public.mb_set_record_archived(
  p_id uuid, p_expected_revision integer, p_archived boolean
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.set_record_archived(p_id, p_expected_revision, p_archived)
$$;

revoke all on function
  public.mb_create_record(uuid, text, text),
  public.mb_edit_record(uuid, integer, text, timestamptz, text, text, text),
  public.mb_classify_record(uuid, integer, text, text, uuid, uuid, uuid, text[]),
  public.mb_set_record_archived(uuid, integer, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  public.mb_create_record(uuid, text, text),
  public.mb_edit_record(uuid, integer, text, timestamptz, text, text, text),
  public.mb_classify_record(uuid, integer, text, text, uuid, uuid, uuid, text[]),
  public.mb_set_record_archived(uuid, integer, boolean)
  to authenticated;

notify pgrst, 'reload schema';
commit;
