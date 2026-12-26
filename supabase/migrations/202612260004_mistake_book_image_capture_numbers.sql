begin;

alter table public.mb_records add column image_capture_number bigint;

with numbered as (
  select r.id, row_number() over (partition by r.user_id order by r.published_at, r.id) as capture_number
  from public.mb_records r where r.captured_text is null and r.published_at is not null
)
update public.mb_records r set image_capture_number = numbered.capture_number
from numbered where r.id = numbered.id;

alter table public.mb_records add constraint mb_records_image_capture_number check (
  (image_capture_number is not null) = (captured_text is null and published_at is not null)
  and (image_capture_number is null or image_capture_number > 0)
);

create unique index mb_records_owner_image_capture_number on public.mb_records (user_id, image_capture_number)
  where image_capture_number is not null;

-- File lifecycle commands already serialize publication under the owner lock.
create or replace function mb_private.record_image_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  update public.mb_records r set
    image_capture_number = case when r.published_at is null and r.captured_text is null then (
      select coalesce(max(p.image_capture_number), 0) + 1 from public.mb_records p
      where p.user_id = new.user_id and p.image_capture_number is not null
    ) else r.image_capture_number end,
    published_at = coalesce(r.published_at, now())
    where r.user_id = new.user_id and r.id = new.record_id;
  return null;
end $$;

create or replace function public.mb_search_records(
  p_archived boolean, p_text text, p_from timestamptz, p_until timestamptz,
  p_subjects uuid[], p_topics uuid[], p_kinds text[],
  p_error_types text[], p_tags text[], p_before timestamptz, p_before_id uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with matches as materialized (
    select r.id, r.user_id, r.captured_text, r.captured_at, r.created_at, r.workflow,
      r.published_at, r.archived_at, r.revision, r.image_capture_number
    from public.mb_records r
    left join public.mb_subjects s on (s.user_id, s.id) = (r.user_id, r.subject_id)
    left join public.mb_topics t on (t.user_id, t.id) = (r.user_id, r.topic_id)
    where r.user_id = (select auth.uid()) and r.published_at is not null
      and (r.archived_at is not null) = p_archived
      and (p_from is null or r.captured_at >= p_from) and (p_until is null or r.captured_at < p_until)
      and (coalesce(cardinality(p_subjects), 0) = 0 or r.subject_id = any(p_subjects))
      and (coalesce(cardinality(p_topics), 0) = 0 or r.topic_id = any(p_topics))
      and (coalesce(cardinality(p_kinds), 0) = 0 or r.kind = any(p_kinds))
      and (coalesce(cardinality(p_error_types), 0) = 0 or r.initial_error_type = any(p_error_types))
      and (coalesce(cardinality(p_tags), 0) = 0 or r.tags && p_tags)
      and (coalesce(p_text, '') = '' or exists (
        select 1 from unnest(array[r.captured_text, r.note, r.question_source, r.question_md,
          r.original_reasoning_md, r.source_text, r.corrected_solution_md, s.name, t.name, r.kind,
          replace(r.capture_reason, '_', ' '), replace(r.initial_error_type, '_', ' ')] || r.tags) value
        where strpos(lower(value), lower(p_text)) > 0
      ))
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

notify pgrst, 'reload schema';
commit;
