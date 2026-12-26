begin;

drop function public.mb_edit_record(uuid, integer, text, timestamptz, text, text, text);
drop function mb_private.edit_record(uuid, integer, text, timestamptz, text, text, text);
drop function public.mb_save_record_draft(uuid, integer, text, text, text, text);
drop function mb_private.save_record_draft(uuid, integer, text, text, text, text);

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
      if new.workflow = 'complete' then
        if new.kind is null or not mb_private.record_ready_to_finish(old.user_id, old.id) then
          raise exception 'Finish requires a record type, a confirmed occurrence and no unresolved drafts';
        end if;
      elsif new.workflow <> 'analysing' or not exists (
        select 1 from public.mb_occurrences o where o.user_id = old.user_id and o.record_id = old.id
      ) then
        raise exception 'Invalid record workflow transition';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.mb_search_records(
  p_archived boolean, p_text text, p_from timestamptz, p_until timestamptz,
  p_subjects uuid[], p_topics uuid[], p_kinds text[],
  p_categories text[], p_tags text[], p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select r.id, r.user_id, r.captured_text, r.captured_at, r.created_at, r.workflow,
      r.published_at, r.archived_at, r.revision, r.image_capture_number
    from public.mb_records r
    left join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
    left join public.mb_topics t on (t.user_id, t.id) = (r.user_id, r.topic_id)
    cross join lateral (
      select coalesce(p_text, '') = '' or exists (
        select 1 from unnest(array[r.captured_text, r.note, r.question_source, r.question_md,
          r.source_text, r.corrected_solution_md, s.name, t.name, r.kind,
          replace(r.capture_reason, '_', ' ')] || r.tags) value
        where strpos(lower(value), lower(p_text)) > 0
      ) as text_matches
    ) search
    where r.user_id = (select auth.uid()) and r.published_at is not null
      and (r.archived_at is not null) = p_archived
      and (p_from is null or r.captured_at >= p_from) and (p_until is null or r.captured_at < p_until)
      and (coalesce(cardinality(p_subjects), 0) = 0 or r.subject_id = any(p_subjects))
      and (coalesce(cardinality(p_topics), 0) = 0 or r.topic_id = any(p_topics))
      and (coalesce(cardinality(p_kinds), 0) = 0 or r.kind = any(p_kinds))
      and (coalesce(cardinality(p_tags), 0) = 0 or r.tags && p_tags)
      and (
        (coalesce(cardinality(p_categories), 0) = 0 and search.text_matches)
        or exists (
          select 1 from public.mb_occurrences o
          where o.user_id = r.user_id and o.record_id = r.id
            and o.voided_at is null and o.category is not null
            and (coalesce(cardinality(p_categories), 0) = 0 or o.category = any(p_categories))
            and (search.text_matches or strpos(replace(o.category, '_', ' '), lower(p_text)) > 0)
        )
      )
  ), next_page as (
    select * from matches
    where p_before is null or (captured_at, id) < (p_before, p_before_id)
    order by captured_at desc, id desc limit 51
  ), visible_rows as (
    select * from next_page order by captured_at desc, id desc limit 50
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(row) order by captured_at desc, id desc) from visible_rows row), '[]'::jsonb),
    'count', (select count(*) from matches),
    'hasMore', (select count(*) > 50 from next_page)
  )
$$;

create or replace function public.mb_linkable_records(p_document uuid, p_text text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as (
    select r.id, r.captured_text, r.question_source, r.question_md, r.captured_at,
      r.workflow, r.archived_at, r.revision, r.image_capture_number,
      exists (
        select 1 from public.mb_record_documents l
        where l.user_id = r.user_id and l.record_id = r.id and l.document_id = p_document
      ) as linked
    from public.mb_records r
    where r.user_id = (select auth.uid()) and r.published_at is not null and r.archived_at is null
      and (coalesce(mb_private.trim_whitespace(p_text), '') = '' or exists (
        select 1 from unnest(array[r.captured_text, r.question_source, r.question_md, r.note,
          r.corrected_solution_md] || r.tags) value
        where strpos(lower(value), lower(mb_private.trim_whitespace(p_text))) > 0
      ))
  )
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'captured_text', m.captured_text, 'question_source', m.question_source,
      'question_md', m.question_md, 'captured_at', m.captured_at, 'workflow', m.workflow,
      'archived_at', m.archived_at, 'revision', m.revision,
      'image_capture_number', m.image_capture_number, 'linked', m.linked
    ) order by m.captured_at desc, m.id desc)
    from (select * from matches order by captured_at desc, id desc limit 50) m
  ), '[]'::jsonb)
$$;

alter table public.mb_records drop column original_reasoning_md;

alter table public.mb_occurrences
  drop constraint mb_occurrences_check1,
  add constraint mb_occurrences_confirmed_diagnosis check (
    confirmed_at is null or (
      wrong_step is not null and evidence is not null and category is not null and cause is not null and correction is not null
    )
  );

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create function mb_private.edit_record(
  p_id uuid, p_expected_revision integer, p_note text, p_observed_at timestamptz,
  p_question_md text, p_source_text text
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  update public.mb_records set note = p_note, observed_at = p_observed_at,
    question_md = p_question_md,
    source_text = p_source_text
    where user_id = mb_private.request_user_id() and id = p_id returning * into item;
  return item;
end $$;

create function mb_private.save_record_draft(
  p_id uuid, p_expected_revision integer, p_question_source text, p_question_md text,
  p_corrected_solution_md text
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  update public.mb_records set question_source = p_question_source, question_md = p_question_md,
    corrected_solution_md = p_corrected_solution_md
    where user_id = item.user_id and id = item.id returning * into item;
  return item;
end $$;

alter function mb_private.edit_record(uuid, integer, text, timestamptz, text, text) owner to mb_record_writer;
alter function mb_private.save_record_draft(uuid, integer, text, text, text) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create function public.mb_edit_record(
  p_id uuid, p_expected_revision integer, p_note text, p_observed_at timestamptz,
  p_question_md text, p_source_text text
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.edit_record(p_id, p_expected_revision, p_note, p_observed_at,
    p_question_md, p_source_text)
$$;

create function public.mb_save_record_draft(
  p_id uuid, p_expected_revision integer, p_question_source text, p_question_md text,
  p_corrected_solution_md text
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.save_record_draft(p_id, p_expected_revision, p_question_source, p_question_md,
    p_corrected_solution_md)
$$;

revoke all on function
  mb_private.edit_record(uuid, integer, text, timestamptz, text, text),
  mb_private.save_record_draft(uuid, integer, text, text, text),
  public.mb_edit_record(uuid, integer, text, timestamptz, text, text),
  public.mb_save_record_draft(uuid, integer, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.edit_record(uuid, integer, text, timestamptz, text, text),
  mb_private.save_record_draft(uuid, integer, text, text, text),
  public.mb_edit_record(uuid, integer, text, timestamptz, text, text),
  public.mb_save_record_draft(uuid, integer, text, text, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
