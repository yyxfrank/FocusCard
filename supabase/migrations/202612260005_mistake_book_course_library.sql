begin;

alter table public.mb_years add column archived_at timestamptz;
alter table public.mb_courses add column archived_at timestamptz;

create table public.mb_resource_types (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id),
  foreign key (user_id, course_id) references public.mb_courses (user_id, id)
);
create unique index mb_resource_types_name on public.mb_resource_types (user_id, course_id, lower(name));

create table public.mb_documents (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  resource_type_id uuid not null,
  file_id uuid not null,
  title text not null check (char_length(title) between 1 and 180),
  source_kind text not null check (source_kind in ('official_handout', 'crib', 'textbook', 'personal_notes', 'external_reference', 'unknown')),
  original_filename text not null check (char_length(original_filename) between 1 and 255 and btrim(original_filename) <> ''
    and original_filename !~ '[[:cntrl:]/]' and strpos(original_filename, chr(92)) = 0),
  author text check (char_length(author) <= 180),
  edition text check (char_length(edition) <= 180),
  notes text check (char_length(notes) <= 3000),
  upload_request jsonb not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id),
  unique (user_id, file_id),
  foreign key (user_id, resource_type_id) references public.mb_resource_types (user_id, id),
  foreign key (user_id, file_id) references public.mb_files (user_id, id)
);
create index mb_documents_resource_type on public.mb_documents (user_id, resource_type_id);

create table public.mb_record_documents (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id uuid not null,
  document_id uuid not null,
  page integer check (page > 0),
  question text check (char_length(question) <= 120),
  note text check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, record_id, id),
  foreign key (user_id, record_id) references public.mb_records (user_id, id) on delete cascade,
  foreign key (user_id, document_id) references public.mb_documents (user_id, id)
);
create unique index mb_record_documents_locator on public.mb_record_documents
  (user_id, record_id, document_id, coalesce(page, 0), lower(coalesce(question, '')), lower(coalesce(note, '')));
create index mb_record_documents_document on public.mb_record_documents (user_id, document_id);

create table public.mb_source_conflicts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id uuid not null,
  first_link_id uuid not null,
  second_link_id uuid not null check (second_link_id <> first_link_id),
  note text not null check (char_length(note) between 1 and 3000),
  created_at timestamptz not null default now(),
  foreign key (user_id, record_id, first_link_id) references public.mb_record_documents (user_id, record_id, id),
  foreign key (user_id, record_id, second_link_id) references public.mb_record_documents (user_id, record_id, id)
);
create index mb_source_conflicts_record on public.mb_source_conflicts (user_id, record_id);

create trigger mb_stamp_revision before update on public.mb_resource_types
  for each row execute function mb_private.stamp_revision();
create trigger mb_stamp_revision before update on public.mb_documents
  for each row execute function mb_private.stamp_revision();
create trigger mb_stamp_revision before update on public.mb_record_documents
  for each row execute function mb_private.stamp_revision();

alter table public.mb_resource_types enable row level security;
alter table public.mb_documents enable row level security;
alter table public.mb_record_documents enable row level security;
alter table public.mb_source_conflicts enable row level security;

revoke all on public.mb_resource_types, public.mb_documents, public.mb_record_documents, public.mb_source_conflicts
  from public, anon, authenticated, service_role;
grant select on public.mb_resource_types, public.mb_documents, public.mb_record_documents, public.mb_source_conflicts to authenticated;
grant select, delete on public.mb_years, public.mb_courses, public.mb_resource_types to mb_record_writer;
grant insert (id, user_id, name), update (name, archived_at) on public.mb_years to mb_record_writer;
grant insert (id, user_id, year_id, name), update (year_id, name, archived_at) on public.mb_courses to mb_record_writer;
grant insert (id, user_id, course_id, name), update (course_id, name, archived_at) on public.mb_resource_types to mb_record_writer;
grant select, insert, update (resource_type_id, title, source_kind, author, edition, notes, archived_at)
  on public.mb_documents to mb_record_writer;
grant select, insert, delete, update (page, question, note) on public.mb_record_documents to mb_record_writer;
grant select, insert, delete on public.mb_source_conflicts to mb_record_writer;
grant execute on function public.mb_reserve_file(uuid, text, text, bigint) to mb_record_writer;

create policy mb_years_library_write on public.mb_years for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mb_courses_library_write on public.mb_courses for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mb_resource_types_read on public.mb_resource_types for select to authenticated using (user_id = (select auth.uid()));
create policy mb_documents_read on public.mb_documents for select to authenticated using (user_id = (select auth.uid()));
create policy mb_record_documents_read on public.mb_record_documents for select to authenticated using (user_id = (select auth.uid()));
create policy mb_source_conflicts_read on public.mb_source_conflicts for select to authenticated using (user_id = (select auth.uid()));
create policy mb_resource_types_write on public.mb_resource_types for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mb_documents_write on public.mb_documents for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mb_record_documents_write on public.mb_record_documents for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy mb_source_conflicts_write on public.mb_source_conflicts for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- A published library PDF is retained for citations and managed by archive.
-- An unfinished reservation can still be cancelled through the file lifecycle.
create function mb_private.protect_library_file()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.mb_documents d where (d.user_id, d.file_id) = (old.user_id, old.id)) then
    raise exception 'Archive library documents to preserve their PDF' using errcode = '55000';
  end if;
  return new;
end $$;

create trigger mb_protect_library_file before update of state on public.mb_files
  for each row when (old.purpose = 'library_document' and old.state = 'ready' and new.state <> 'ready')
  execute function mb_private.protect_library_file();

create function mb_private.remove_cancelled_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  delete from public.mb_documents d where (d.user_id, d.file_id) = (new.user_id, new.id);
  return null;
end $$;

create trigger mb_remove_cancelled_document after update of state on public.mb_files
  for each row when (old.purpose = 'library_document' and old.state = 'deleting' and new.state = 'deleted')
  execute function mb_private.remove_cancelled_document();

revoke all on function mb_private.protect_library_file(), mb_private.remove_cancelled_document()
  from public, anon, authenticated, service_role;

commit;
