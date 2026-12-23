begin;

-- Keep mb_private outside the API's exposed schemas.
create schema if not exists mb_private;
revoke all on schema mb_private from public, anon, authenticated, service_role;
grant usage on schema mb_private to authenticated;

-- Use the same Unicode whitespace set for labels, tags and evidence checks,
-- independent of the database locale. Never trim the stored evidence itself.
create or replace function mb_private.trim_whitespace(value text)
returns text language sql immutable strict security invoker set search_path = '' as $$
  select btrim(value, U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680'
    || U&'\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;
revoke all on function mb_private.trim_whitespace(text) from public, anon, authenticated, service_role;
-- Label insert triggers run as the caller.
grant execute on function mb_private.trim_whitespace(text) to authenticated;

create table if not exists public.mb_subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id)
);
create unique index if not exists mb_subjects_name on public.mb_subjects (user_id, lower(name));

create table if not exists public.mb_topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject_id uuid not null,
  name text not null check (name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id),
  unique (user_id, subject_id, id),
  foreign key (user_id, subject_id) references public.mb_subjects (user_id, id)
);
create unique index if not exists mb_topics_name on public.mb_topics (user_id, subject_id, lower(name));

create table if not exists public.mb_years (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id)
);
create unique index if not exists mb_years_name on public.mb_years (user_id, lower(name));

create table if not exists public.mb_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year_id uuid not null,
  name text not null check (name <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  unique (user_id, id),
  foreign key (user_id, year_id) references public.mb_years (user_id, id)
);
create unique index if not exists mb_courses_name on public.mb_courses (user_id, year_id, lower(name));

create table if not exists public.mb_records (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  captured_text text,
  captured_at timestamptz not null default now(),
  published_at timestamptz,
  observed_at timestamptz,
  note text,
  -- Compare retries even after the editable note changes.
  capture_note_digest bytea,
  question_md text,
  original_reasoning_md text,
  source_text text,
  kind text check (kind in ('problem', 'concept')),
  capture_reason text check (capture_reason in (
    'wrong_answer', 'flawed_reasoning', 'guess', 'unreliable_method', 'conceptual_gap'
  )),
  subject_id uuid,
  topic_id uuid,
  course_id uuid,
  tags text[] not null default '{}',
  workflow text not null default 'inbox' check (workflow in ('inbox', 'analysing', 'complete')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision > 0),
  revision_xid xid8 not null default pg_current_xact_id(),
  unique (user_id, id),
  foreign key (user_id, course_id) references public.mb_courses (user_id, id),
  foreign key (user_id, subject_id) references public.mb_subjects (user_id, id),
  -- MATCH SIMPLE skips a composite FK if any column is null.
  check (topic_id is null or subject_id is not null),
  foreign key (user_id, subject_id, topic_id) references public.mb_topics (user_id, subject_id, id),
  constraint mb_records_nonblank_text check (
    captured_text is null or mb_private.trim_whitespace(captured_text) <> ''
  ),
  -- Slice 2 replaces only this publication gate when ready images exist.
  constraint mb_records_text_publication check (published_at is null or captured_text is not null),
  check (workflow = 'inbox' or published_at is not null),
  check (workflow <> 'complete' or kind is not null)
);
create index if not exists mb_records_inbox on public.mb_records
  (user_id, workflow, captured_at desc, id desc) where published_at is not null and archived_at is null;
create index if not exists mb_records_date on public.mb_records (user_id, captured_at desc, id desc);
create index if not exists mb_records_course_date on public.mb_records (user_id, course_id, captured_at desc, id desc);
create index if not exists mb_records_subject_topic on public.mb_records (user_id, subject_id, topic_id);

alter table public.mb_subjects enable row level security;
alter table public.mb_topics enable row level security;
alter table public.mb_years enable row level security;
alter table public.mb_courses enable row level security;
alter table public.mb_records enable row level security;

revoke all on public.mb_subjects, public.mb_topics, public.mb_years, public.mb_courses,
  public.mb_records from public, anon, authenticated, service_role;
grant select on public.mb_subjects, public.mb_topics, public.mb_years, public.mb_courses,
  public.mb_records to authenticated;
grant insert (name) on public.mb_subjects, public.mb_years to authenticated;
grant insert (name, subject_id) on public.mb_topics to authenticated;
grant insert (name, year_id) on public.mb_courses to authenticated;

drop policy if exists mb_subjects_read on public.mb_subjects;
create policy mb_subjects_read on public.mb_subjects for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists mb_subjects_create on public.mb_subjects;
create policy mb_subjects_create on public.mb_subjects for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists mb_topics_read on public.mb_topics;
create policy mb_topics_read on public.mb_topics for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists mb_topics_create on public.mb_topics;
create policy mb_topics_create on public.mb_topics for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists mb_years_read on public.mb_years;
create policy mb_years_read on public.mb_years for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists mb_years_create on public.mb_years;
create policy mb_years_create on public.mb_years for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists mb_courses_read on public.mb_courses;
create policy mb_courses_read on public.mb_courses for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists mb_courses_create on public.mb_courses;
create policy mb_courses_create on public.mb_courses for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists mb_records_read on public.mb_records;
create policy mb_records_read on public.mb_records for select to authenticated
  using (user_id = (select auth.uid()));

create or replace function mb_private.prepare_label()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.name := mb_private.trim_whitespace(new.name);
  return new;
end $$;

create or replace function mb_private.stamp_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.user_id, new.id, new.created_at) is distinct from (old.user_id, old.id, old.created_at) then
    raise exception 'Cannot change Mistake Book identity';
  end if;
  new.updated_at := now();
  new.revision := old.revision + 1;
  if tg_table_name = 'mb_records' then
    -- Use the top-level transaction ID. Row xmin can refer to a savepoint.
    new.revision_xid := pg_current_xact_id();
    if old.revision_xid = new.revision_xid and old.updated_at = new.updated_at then
      new.revision := old.revision;
    end if;
  end if;
  return new;
end $$;

create or replace function mb_private.guard_record()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.workflow <> 'inbox' then raise exception 'Captures start in Inbox'; end if;
  else
    if (new.captured_text, new.captured_at, new.capture_note_digest, new.published_at)
      is distinct from (old.captured_text, old.captured_at, old.capture_note_digest, old.published_at) then
      raise exception 'Cannot change original capture';
    end if;
    -- Derive the first transition here. Finish requires Slice 3 occurrences.
    if new.workflow is distinct from old.workflow then
      raise exception 'Invalid record workflow transition';
    end if;
    if old.workflow = 'inbox' and mb_private.trim_whitespace(new.original_reasoning_md) <> '' then
      new.workflow := 'analysing';
    end if;
  end if;
  return new;
end $$;

revoke all on function mb_private.prepare_label(), mb_private.stamp_revision(), mb_private.guard_record()
  from public, anon, authenticated, service_role;

create or replace trigger mb_prepare_label before insert or update on public.mb_subjects
  for each row execute function mb_private.prepare_label();
create or replace trigger mb_prepare_label before insert or update on public.mb_topics
  for each row execute function mb_private.prepare_label();
create or replace trigger mb_prepare_label before insert or update on public.mb_years
  for each row execute function mb_private.prepare_label();
create or replace trigger mb_prepare_label before insert or update on public.mb_courses
  for each row execute function mb_private.prepare_label();
create or replace trigger mb_guard_record before insert or update on public.mb_records
  for each row execute function mb_private.guard_record();

create or replace trigger mb_stamp_revision before update on public.mb_subjects
  for each row execute function mb_private.stamp_revision();
create or replace trigger mb_stamp_revision before update on public.mb_topics
  for each row execute function mb_private.stamp_revision();
create or replace trigger mb_stamp_revision before update on public.mb_years
  for each row execute function mb_private.stamp_revision();
create or replace trigger mb_stamp_revision before update on public.mb_courses
  for each row execute function mb_private.stamp_revision();
create or replace trigger mb_stamp_revision before update on public.mb_records
  for each row execute function mb_private.stamp_revision();

commit;
