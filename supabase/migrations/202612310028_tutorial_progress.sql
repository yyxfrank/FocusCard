begin;

create table public.tutorial_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  tutorial_version integer not null check (tutorial_version > 0),
  status text not null check (status in ('not_started', 'dismissed', 'completed')),
  updated_at timestamptz not null default now(),
  primary key (user_id, tutorial_version)
);

alter table public.tutorial_progress enable row level security;
revoke all on public.tutorial_progress from public, anon, authenticated;
grant select, update (status) on public.tutorial_progress to authenticated;
grant all on public.tutorial_progress to service_role;

create policy tutorial_read_own on public.tutorial_progress for select to authenticated
  using (user_id = (select auth.uid()));
create policy tutorial_update_own on public.tutorial_progress for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and status in ('dismissed', 'completed'));

create function public.touch_tutorial_progress()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger touch_tutorial_progress before update on public.tutorial_progress
  for each row execute function public.touch_tutorial_progress();

create function public.initialize_tutorial_progress()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tutorial_progress (user_id, tutorial_version, status)
  values (new.id, 1, 'not_started');
  return new;
end;
$$;
revoke all on function public.initialize_tutorial_progress() from public, anon, authenticated;

-- Install the trigger before backfilling so registration cannot fall between the two.
create trigger initialize_tutorial_progress after insert on auth.users
  for each row execute function public.initialize_tutorial_progress();

insert into public.tutorial_progress (user_id, tutorial_version, status)
select id, 1, 'dismissed' from auth.users;

commit;
