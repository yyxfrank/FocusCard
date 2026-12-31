begin;

create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;
revoke all on schema vault from public, anon, authenticated;

create schema ai_private;
revoke all on schema ai_private from public, anon, authenticated;

create table ai_private.provider_settings (
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in ('flashcards', 'mistakes')),
  provider text not null check (provider in ('openai', 'gemini', 'deepseek')),
  model text check (model ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  secret_id uuid unique references vault.secrets(id),
  activated_at timestamptz,
  primary key (user_id, feature, provider)
);
alter table ai_private.provider_settings enable row level security;
revoke all on ai_private.provider_settings from public, anon, authenticated;

create function ai_private.delete_provider_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;
revoke all on function ai_private.delete_provider_secret() from public, anon, authenticated;
create trigger delete_provider_secret after delete on ai_private.provider_settings
for each row when (old.secret_id is not null) execute function ai_private.delete_provider_secret();

create function public.get_account_ai_settings(p_user_id uuid)
returns table (feature text, provider text, model text, api_key text, active boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'Sign in to access AI settings' using errcode = '42501';
  end if;
  return query
    select s.feature, s.provider, s.model, v.decrypted_secret,
      coalesce(s.activated_at is not null and
        row_number() over (partition by s.feature order by s.activated_at desc nulls last, s.provider) = 1, false)
    from ai_private.provider_settings s
    left join vault.decrypted_secrets v on v.id = s.secret_id
    where s.user_id = p_user_id;
end;
$$;

-- Each request updates a single provider. A null model keeps the current
-- model, and an empty key removes only that provider's saved credential.
create function public.save_account_ai_provider(p_user_id uuid, p_feature text, p_provider text,
  p_model text, p_api_key text, p_activate boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  previous_secret uuid;
  next_secret uuid;
begin
  if auth.uid() is null or p_user_id is distinct from auth.uid() then
    raise exception 'Sign in to access AI settings' using errcode = '42501';
  end if;
  if p_feature is null or p_feature not in ('flashcards', 'mistakes')
    or p_provider is null or p_provider not in ('openai', 'gemini', 'deepseek')
    or (p_model is not null and p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$')
    or p_api_key is null or (p_api_key <> '' and (length(p_api_key) not between 8 and 4096
      or p_api_key collate "C" !~ '^[!-~]+$')) then
    raise exception 'Invalid AI settings' using errcode = '22023';
  end if;

  insert into ai_private.provider_settings (user_id, feature, provider)
    values (p_user_id, p_feature, p_provider) on conflict do nothing;
  select secret_id into previous_secret from ai_private.provider_settings
    where user_id = p_user_id and feature = p_feature and provider = p_provider for update;
  if p_api_key = '' then
    next_secret := null;
  elsif previous_secret is null then
    next_secret := vault.create_secret(p_api_key);
  else
    perform vault.update_secret(previous_secret, p_api_key);
    next_secret := previous_secret;
  end if;

  update ai_private.provider_settings
    set model = coalesce(p_model, model), secret_id = next_secret,
        activated_at = case when p_activate then clock_timestamp() else activated_at end
    where user_id = p_user_id and feature = p_feature and provider = p_provider;
  if next_secret is null and previous_secret is not null then
    delete from vault.secrets where id = previous_secret;
  end if;
end;
$$;

revoke all on function public.get_account_ai_settings(uuid),
  public.save_account_ai_provider(uuid, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.get_account_ai_settings(uuid),
  public.save_account_ai_provider(uuid, text, text, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
