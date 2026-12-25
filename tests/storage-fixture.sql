-- Minimal Storage metadata and operation helpers for SQL policy tests.
-- The hosted Storage API owns transfers and these tables in a real project.
create schema storage;
create table storage.buckets (
  id text primary key,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  versioning_status text not null default 'DISABLED'
);
create table storage.objects (
  bucket_id text not null references storage.buckets(id),
  name text not null,
  owner_id text,
  version text,
  metadata jsonb,
  user_metadata jsonb,
  primary key (bucket_id, name)
);
create function storage.allow_only_operation(expected text)
returns boolean language sql stable as $$
  select coalesce(
    regexp_replace(current_setting('storage.test_operation', true), '^storage[.]', '') =
      nullif(regexp_replace(expected, '^storage[.]', ''), ''),
    false
  )
$$;
create function storage.allow_any_operation(expected text[])
returns boolean language sql stable as $$
  select exists (
    select 1 from unnest(expected) as operation(name)
    where storage.allow_only_operation(operation.name)
  )
$$;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.buckets, storage.objects to anon, authenticated;
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;
