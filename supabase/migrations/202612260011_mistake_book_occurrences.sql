begin;

create table public.mb_patterns (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 180 and btrim(title) <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id)
);
create unique index mb_patterns_owner_title on public.mb_patterns (user_id, lower(title));

create table public.mb_occurrences (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id uuid not null,
  observed_at timestamptz not null,
  wrong_step text check (char_length(wrong_step) <= 4000),
  evidence text check (char_length(evidence) <= 4000),
  category text check (category in ('knowledge_gap', 'misunderstanding', 'retrieval_failure',
    'condition_omission', 'reasoning_error', 'execution_error')),
  cause text check (char_length(cause) <= 4000),
  correction text check (char_length(correction) <= 4000),
  rule_trigger text check (char_length(rule_trigger) <= 4000),
  rule_action text check (char_length(rule_action) <= 4000),
  rule_verification text check (char_length(rule_verification) <= 4000),
  pattern_id uuid,
  confirmed_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id),
  foreign key (user_id, record_id) references public.mb_records (user_id, id) on delete cascade,
  foreign key (user_id, pattern_id) references public.mb_patterns (user_id, id),
  check ((pattern_id is not null) = (confirmed_at is not null)),
  check (confirmed_at is null or (
    wrong_step is not null and evidence is not null and category is not null and cause is not null
    and correction is not null and rule_trigger is not null and rule_action is not null and rule_verification is not null
  ))
);
create index mb_occurrences_record on public.mb_occurrences (user_id, record_id, created_at, id);
create index mb_occurrences_confirmed_pattern on public.mb_occurrences (user_id, pattern_id, observed_at desc, id)
  where confirmed_at is not null and voided_at is null;

create table public.mb_occurrence_sources (
  user_id uuid not null references auth.users(id) on delete cascade,
  occurrence_id uuid not null,
  document_id uuid not null,
  page integer check (page > 0),
  question text check (char_length(question) <= 120),
  note text check (char_length(note) <= 1000),
  foreign key (user_id, occurrence_id) references public.mb_occurrences (user_id, id) on delete cascade,
  foreign key (user_id, document_id) references public.mb_documents (user_id, id)
);
create unique index mb_occurrence_sources_locator on public.mb_occurrence_sources
  (user_id, occurrence_id, document_id, coalesce(page, 0), lower(coalesce(question, '')), lower(coalesce(note, '')));
create index mb_occurrence_sources_document on public.mb_occurrence_sources (user_id, document_id);

create table public.mb_occurrence_history (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  occurrence_id uuid not null,
  action text not null check (action in ('draft', 'confirm', 'correct', 'void')),
  reason text check (char_length(reason) between 1 and 1000),
  request jsonb not null,
  before_state jsonb,
  after_state jsonb not null,
  record_result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id),
  foreign key (user_id, occurrence_id) references public.mb_occurrences (user_id, id) on delete cascade,
  check (action not in ('correct', 'void') or reason is not null)
);
create index mb_occurrence_history_occurrence on public.mb_occurrence_history (user_id, occurrence_id, created_at, request_id);

create trigger mb_stamp_revision before update on public.mb_patterns
  for each row execute function mb_private.stamp_revision();
create trigger mb_stamp_revision before update on public.mb_occurrences
  for each row execute function mb_private.stamp_revision();

alter table public.mb_patterns enable row level security;
revoke all on public.mb_patterns from public, anon, authenticated, service_role;
grant select on public.mb_patterns to authenticated;
grant select, insert, update (title) on public.mb_patterns to mb_record_writer;
create policy mb_patterns_owner_read on public.mb_patterns for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_patterns_owner_write on public.mb_patterns for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.mb_occurrences enable row level security;
revoke all on public.mb_occurrences from public, anon, authenticated, service_role;
grant select on public.mb_occurrences to authenticated;
grant select, insert, update (wrong_step, evidence, category, cause, correction, rule_trigger, rule_action, rule_verification, pattern_id, confirmed_at, voided_at) on public.mb_occurrences to mb_record_writer;
create policy mb_occurrences_owner_read on public.mb_occurrences for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_occurrences_owner_write on public.mb_occurrences for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.mb_occurrence_sources enable row level security;
revoke all on public.mb_occurrence_sources from public, anon, authenticated, service_role;
grant select on public.mb_occurrence_sources to authenticated;
grant select, insert, delete on public.mb_occurrence_sources to mb_record_writer;
create policy mb_occurrence_sources_owner_read on public.mb_occurrence_sources for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_occurrence_sources_owner_write on public.mb_occurrence_sources for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.mb_occurrence_history enable row level security;
revoke all on public.mb_occurrence_history from public, anon, authenticated, service_role;
grant select on public.mb_occurrence_history to authenticated;
grant select, insert on public.mb_occurrence_history to mb_record_writer;
create policy mb_occurrence_history_owner_read on public.mb_occurrence_history for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_occurrence_history_owner_write on public.mb_occurrence_history for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant update (workflow) on public.mb_records to mb_record_writer;

create function mb_private.record_ready_to_finish(p_owner uuid, p_record uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.mb_occurrences o where o.user_id = p_owner and o.record_id = p_record
      and o.voided_at is null and o.confirmed_at is not null)
    and not exists (select 1 from public.mb_occurrences o where o.user_id = p_owner and o.record_id = p_record
      and o.voided_at is null and o.confirmed_at is null)
$$;
revoke all on function mb_private.record_ready_to_finish(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function mb_private.record_ready_to_finish(uuid, uuid) to mb_record_writer;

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
    elsif old.workflow = 'inbox' and mb_private.trim_whitespace(new.original_reasoning_md) <> '' then
      new.workflow := 'analysing';
    end if;
  end if;
  return new;
end $$;

-- Keep original PDFs available for both current citations and confirmed history.
create or replace function mb_private.protect_library_file()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.mb_documents d join public.mb_record_documents l
      on (l.user_id, l.document_id) = (d.user_id, d.id)
    where (d.user_id, d.file_id) = (old.user_id, old.id)
  ) then
    raise exception 'Unlink this document from all mistakes before deleting it.' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.mb_documents d
    where (d.user_id, d.file_id) = (old.user_id, old.id) and (
      exists (select 1 from public.mb_occurrence_sources s where (s.user_id, s.document_id) = (d.user_id, d.id))
      or exists (
        select 1 from public.mb_occurrence_history h
        where h.user_id = d.user_id and h.action in ('confirm', 'correct', 'void')
          and h.after_state->'sources' @> jsonb_build_array(jsonb_build_object('document_id', d.id))
      )
    )
  ) then
    raise exception 'This PDF is cited in an occurrence or its diagnosis history. Archive it to keep the citation.'
      using errcode = '23503';
  end if;
  return new;
end $$;

commit;
