begin;

alter table public.mb_patterns
  add column scope text not null default 'global',
  add column subject_id uuid,
  add column topic_id uuid,
  add column shared_cause text check (char_length(shared_cause) <= 4000),
  add column rule text check (char_length(rule) <= 4000),
  add column retired_at timestamptz,
  add constraint mb_pattern_scope check (
    (scope = 'global' and subject_id is null and topic_id is null)
    or (scope = 'domain' and subject_id is not null)
  ),
  add foreign key (user_id, subject_id) references public.mb_subjects (user_id, id),
  add foreign key (user_id, subject_id, topic_id) references public.mb_topics (user_id, subject_id, id);

drop index public.mb_patterns_owner_title;
create unique index mb_patterns_global_title on public.mb_patterns (user_id, lower(title)) where scope = 'global';
create unique index mb_patterns_domain_title on public.mb_patterns (user_id, subject_id, lower(title)) where scope = 'domain';

create table public.mb_pattern_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  global_pattern_id uuid not null,
  domain_pattern_id uuid not null,
  explanation text check (char_length(explanation) <= 1000),
  created_at timestamptz not null default now(),
  primary key (user_id, global_pattern_id, domain_pattern_id),
  foreign key (user_id, global_pattern_id) references public.mb_patterns (user_id, id) on delete cascade,
  foreign key (user_id, domain_pattern_id) references public.mb_patterns (user_id, id) on delete cascade,
  check (global_pattern_id <> domain_pattern_id)
);
create index mb_pattern_links_domain on public.mb_pattern_links (user_id, domain_pattern_id, global_pattern_id);
create index mb_occurrences_confirmed_owner_date on public.mb_occurrences (user_id, observed_at desc, id desc)
  where confirmed_at is not null and voided_at is null;

alter table public.mb_pattern_links enable row level security;
revoke all on public.mb_pattern_links from public, anon, authenticated, service_role;
grant select on public.mb_pattern_links to authenticated;
grant select, insert, delete on public.mb_pattern_links to mb_record_writer;
create policy mb_pattern_links_read on public.mb_pattern_links for select to authenticated
  using (user_id = (select auth.uid()));
create policy mb_pattern_links_write on public.mb_pattern_links for all to mb_record_writer
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant update (scope, subject_id, topic_id, shared_cause, rule, retired_at) on public.mb_patterns to mb_record_writer;
grant select, insert (user_id, name) on public.mb_subjects to mb_record_writer;
create policy mb_pattern_subjects_read on public.mb_subjects for select to mb_record_writer
  using (user_id = (select auth.uid()));
create policy mb_pattern_subjects_create on public.mb_subjects for insert to mb_record_writer
  with check (user_id = (select auth.uid()));
grant select on public.mb_topics to mb_record_writer;
create policy mb_pattern_topics_read on public.mb_topics for select to mb_record_writer
  using (user_id = (select auth.uid()));

create function mb_private.require_active_primary_pattern()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.pattern_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.pattern_id is not distinct from old.pattern_id then return new; end if;
  perform 1 from public.mb_patterns p
    where p.user_id = new.user_id and p.id = new.pattern_id and p.retired_at is null for share;
  if not found then raise exception 'Primary Pattern is unavailable or retired' using errcode = 'P0002'; end if;
  return new;
end $$;
revoke all on function mb_private.require_active_primary_pattern() from public, anon, authenticated, service_role;
grant execute on function mb_private.require_active_primary_pattern() to mb_record_writer;
create trigger mb_require_active_primary_pattern before insert or update of pattern_id on public.mb_occurrences
  for each row execute function mb_private.require_active_primary_pattern();

create function mb_private.save_pattern(
  p_id uuid, p_expected_revision integer, p_title text, p_scope text, p_subject_id uuid, p_subject_name text,
  p_topic_id uuid, p_shared_cause text, p_rule text, p_retired boolean
) returns public.mb_patterns language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  item public.mb_patterns;
  title_value text := nullif(mb_private.trim_whitespace(p_title), '');
  subject_name text := nullif(mb_private.trim_whitespace(p_subject_name), '');
  subject_id_value uuid := p_subject_id;
  cause_value text := nullif(mb_private.trim_whitespace(p_shared_cause), '');
  rule_value text := nullif(mb_private.trim_whitespace(p_rule), '');
begin
  if p_id is null or p_scope is null or p_scope not in ('global', 'domain')
    or title_value is null or p_retired is null
    or (p_scope = 'global' and (p_subject_id is not null or subject_name is not null or p_topic_id is not null))
    or (p_scope = 'domain' and ((p_subject_id is null) = (subject_name is null))) then
    raise exception 'A Pattern requires a title and a Domain Pattern requires exactly one subject' using errcode = '22023';
  end if;
  if subject_name is not null then
    if char_length(subject_name) > 120 then raise exception 'Subject name is too long' using errcode = '22023'; end if;
    insert into public.mb_subjects (user_id, name) values (owner_id, subject_name)
      on conflict (user_id, lower(name)) do nothing;
    select s.id into subject_id_value from public.mb_subjects s
      where s.user_id = owner_id and lower(s.name) = lower(subject_name);
  end if;
  if (subject_id_value is not null and not exists (
    select 1 from public.mb_subjects s where s.user_id = owner_id and s.id = subject_id_value
  )) or (p_topic_id is not null and not exists (
    select 1 from public.mb_topics t where t.user_id = owner_id and t.subject_id = subject_id_value and t.id = p_topic_id
  )) then raise exception 'Subject or topic is unavailable' using errcode = 'P0002'; end if;

  select p.* into item from public.mb_patterns p where p.user_id = owner_id and p.id = p_id for update;
  if not found then
    if p_expected_revision is not null then raise exception 'Pattern is unavailable' using errcode = 'P0002'; end if;
    insert into public.mb_patterns (id, user_id, title, scope, subject_id, topic_id, shared_cause, rule, retired_at)
      values (p_id, owner_id, title_value, p_scope, subject_id_value, p_topic_id, cause_value, rule_value,
        case when p_retired then now() end) returning * into item;
    return item;
  end if;
  if (item.title, item.scope, item.subject_id, item.topic_id, item.shared_cause, item.rule, item.retired_at is not null)
    is not distinct from (title_value, p_scope, subject_id_value, p_topic_id, cause_value, rule_value, p_retired) then
    return item;
  end if;
  if item.revision is distinct from p_expected_revision then raise exception 'Pattern revision conflict'; end if;
  if item.scope <> p_scope and exists (
    select 1 from public.mb_pattern_links l where l.user_id = owner_id
      and (l.global_pattern_id = item.id or l.domain_pattern_id = item.id)
  ) then raise exception 'Remove existing Pattern links before changing scope' using errcode = '22023'; end if;
  update public.mb_patterns p set title = title_value, scope = p_scope, subject_id = subject_id_value,
    topic_id = p_topic_id, shared_cause = cause_value, rule = rule_value,
    retired_at = case when p_retired then coalesce(p.retired_at, now()) end
    where p.user_id = owner_id and p.id = p_id returning * into item;
  return item;
end $$;

create function mb_private.set_pattern_link(p_global uuid, p_domain uuid, p_linked boolean, p_explanation text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := mb_private.lock_file_owner();
  explanation_value text := nullif(mb_private.trim_whitespace(p_explanation), '');
begin
  if p_global is null or p_domain is null or p_global = p_domain or p_linked is null then
    raise exception 'Choose a Global and a Domain Pattern' using errcode = '22023';
  end if;
  if not exists (select 1 from public.mb_patterns p where p.user_id = owner_id and p.id = p_global and p.scope = 'global')
    or not exists (select 1 from public.mb_patterns p where p.user_id = owner_id and p.id = p_domain and p.scope = 'domain') then
    raise exception 'A Global or Domain Pattern is unavailable' using errcode = 'P0002';
  end if;
  if p_linked then
    if exists (select 1 from public.mb_patterns p where p.user_id = owner_id and p.id in (p_global, p_domain)
      and p.retired_at is not null) then
      raise exception 'Restore retired Patterns before linking' using errcode = '22023';
    end if;
    insert into public.mb_pattern_links (user_id, global_pattern_id, domain_pattern_id, explanation)
      values (owner_id, p_global, p_domain, explanation_value)
      on conflict (user_id, global_pattern_id, domain_pattern_id) do nothing;
  else
    delete from public.mb_pattern_links l
      where l.user_id = owner_id and l.global_pattern_id = p_global and l.domain_pattern_id = p_domain;
  end if;
  return p_linked;
end $$;

grant mb_record_writer to current_user;
grant create on schema mb_private to mb_record_writer;
alter function mb_private.save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean) owner to mb_record_writer;
alter function mb_private.set_pattern_link(uuid, uuid, boolean, text) owner to mb_record_writer;
revoke create on schema mb_private from mb_record_writer;
revoke mb_record_writer from current_user;

create function public.mb_save_pattern(
  p_id uuid, p_expected_revision integer, p_title text, p_scope text, p_subject_id uuid, p_subject_name text,
  p_topic_id uuid, p_shared_cause text, p_rule text, p_retired boolean
) returns public.mb_patterns language sql security invoker set search_path = '' as $$
  select mb_private.save_pattern(p_id, p_expected_revision, p_title, p_scope, p_subject_id, p_subject_name,
    p_topic_id, p_shared_cause, p_rule, p_retired)
$$;

create function public.mb_set_pattern_link(p_global uuid, p_domain uuid, p_linked boolean, p_explanation text)
returns boolean language sql security invoker set search_path = '' as $$
  select mb_private.set_pattern_link(p_global, p_domain, p_linked, p_explanation)
$$;

revoke all on function
  mb_private.save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean),
  public.mb_save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean),
  mb_private.set_pattern_link(uuid, uuid, boolean, text), public.mb_set_pattern_link(uuid, uuid, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function
  mb_private.save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean),
  public.mb_save_pattern(uuid, integer, text, text, uuid, text, uuid, text, text, boolean),
  mb_private.set_pattern_link(uuid, uuid, boolean, text), public.mb_set_pattern_link(uuid, uuid, boolean, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
