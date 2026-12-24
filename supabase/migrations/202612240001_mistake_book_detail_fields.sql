begin;

-- Historical notes, source material and capture reasons keep their original meaning.
alter table public.mb_records
  add column if not exists question_source text check (question_source !~ E'[\r\n]'),
  add column if not exists corrected_solution_md text,
  add column if not exists initial_error_type text check (initial_error_type in (
    'calculation_execution', 'question_interpretation', 'formula_application',
    'condition_omission', 'problem_modelling', 'conceptual_misunderstanding',
    'recall_failure', 'guess_unreliable_method'
  ));

grant update (question_source, corrected_solution_md, initial_error_type)
  on public.mb_records to mb_record_writer;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;

create or replace function mb_private.save_record_draft(
  p_id uuid, p_expected_revision integer, p_question_source text, p_question_md text,
  p_original_reasoning_md text, p_corrected_solution_md text
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  update public.mb_records set question_source = p_question_source, question_md = p_question_md,
    original_reasoning_md = p_original_reasoning_md, corrected_solution_md = p_corrected_solution_md
    where user_id = item.user_id and id = item.id returning * into item;
  return item;
end $$;

create or replace function mb_private.save_record_classification(
  p_id uuid, p_expected_revision integer, p_kind text, p_initial_error_type text,
  p_subject_id uuid, p_topic_id uuid, p_tags text[]
) returns public.mb_records language plpgsql security definer set search_path = '' as $$
declare
  item public.mb_records;
begin
  if mb_private.request_user_id() is null then raise exception 'Sign in to use Mistake Book'; end if;
  item := mb_private.lock_record(p_id, p_expected_revision);
  -- Reuse tag normalization and keep the existing course and legacy reason.
  perform mb_private.classify_record(item.id, item.revision, p_kind, item.capture_reason,
    item.course_id, p_subject_id, p_topic_id, p_tags);
  -- The existing revision trigger stamps one revision for both writes.
  update public.mb_records set initial_error_type = p_initial_error_type
    where user_id = item.user_id and id = item.id returning * into item;
  return item;
end $$;

revoke all on function
  mb_private.save_record_draft(uuid, integer, text, text, text, text),
  mb_private.save_record_classification(uuid, integer, text, text, uuid, uuid, text[])
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.save_record_draft(uuid, integer, text, text, text, text),
  mb_private.save_record_classification(uuid, integer, text, text, uuid, uuid, text[])
  to authenticated;

alter function mb_private.save_record_draft(uuid, integer, text, text, text, text) owner to mb_record_writer;
alter function mb_private.save_record_classification(uuid, integer, text, text, uuid, uuid, text[]) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create or replace function public.mb_save_record_draft(
  p_id uuid, p_expected_revision integer, p_question_source text, p_question_md text,
  p_original_reasoning_md text, p_corrected_solution_md text
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.save_record_draft(p_id, p_expected_revision, p_question_source, p_question_md,
    p_original_reasoning_md, p_corrected_solution_md)
$$;

create or replace function public.mb_save_record_classification(
  p_id uuid, p_expected_revision integer, p_kind text, p_initial_error_type text,
  p_subject_id uuid, p_topic_id uuid, p_tags text[]
) returns public.mb_records language sql security invoker set search_path = '' as $$
  select mb_private.save_record_classification(p_id, p_expected_revision, p_kind, p_initial_error_type,
    p_subject_id, p_topic_id, p_tags)
$$;

revoke all on function
  public.mb_save_record_draft(uuid, integer, text, text, text, text),
  public.mb_save_record_classification(uuid, integer, text, text, uuid, uuid, text[])
  from public, anon, authenticated, service_role;
grant execute on function
  public.mb_save_record_draft(uuid, integer, text, text, text, text),
  public.mb_save_record_classification(uuid, integer, text, text, uuid, uuid, text[])
  to authenticated;

notify pgrst, 'reload schema';
commit;
