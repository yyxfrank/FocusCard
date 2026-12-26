begin;

-- Document <-> mistake relationships are stored canonically in mb_record_documents.
-- These read helpers expose the same relationship from the document side.

create function public.mb_document_mistakes(p_document uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id, 'revision', l.revision, 'record_id', r.id,
    'page', l.page, 'question', l.question, 'note', l.note, 'created_at', l.created_at,
    'captured_text', r.captured_text, 'question_source', r.question_source,
    'image_capture_number', r.image_capture_number,
    'workflow', r.workflow, 'archived_at', r.archived_at, 'captured_at', r.captured_at
  ) order by l.created_at, l.id), '[]'::jsonb)
  from public.mb_record_documents l
  join public.mb_records r on (r.user_id, r.id) = (l.user_id, l.record_id)
  where l.user_id = (select auth.uid()) and l.document_id = p_document and r.published_at is not null
$$;

create function public.mb_linkable_records(p_document uuid, p_text text)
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
          r.original_reasoning_md, r.corrected_solution_md] || r.tags) value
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

revoke all on function public.mb_document_mistakes(uuid), public.mb_linkable_records(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mb_document_mistakes(uuid), public.mb_linkable_records(uuid, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
