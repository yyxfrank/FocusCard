-- Read both counts from the same snapshot, independent of the API row limit.
begin;

create or replace function public.mb_dashboard_counts()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Sign in to view your dashboard'; end if;

  return (
    select jsonb_build_object(
      'total', count(*),
      'inbox', count(*) filter (where workflow = 'inbox' and archived_at is null)
    )
    from public.mb_records
    where user_id = owner_id and published_at is not null
  );
end $$;

revoke all on function public.mb_dashboard_counts() from public, anon, authenticated, service_role;
grant execute on function public.mb_dashboard_counts() to authenticated;
notify pgrst, 'reload schema';
commit;
