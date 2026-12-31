begin;

create or replace function public.delete_local_guide(p_guide_id bigint, p_password text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_id bigint;
begin
  if not app_private.check_existing_admin_password(p_password) then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_guide_id is null then
    raise exception 'INVALID_GUIDE_ACTION' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.get_guide_unsettled_balances()
    where guide_id = p_guide_id and unsettled_amount > 0
  ) then
    raise exception 'GUIDE_HAS_UNSETTLED_BALANCE' using errcode = '22023';
  end if;
  update public.guides
  set is_active = false, deleted_at = pg_catalog.now()
  where id = p_guide_id and guide_type = 'local' and deleted_at is null
  returning id into changed_id;
  if changed_id is null then
    raise exception 'GUIDE_NOT_FOUND' using errcode = '22023';
  end if;
  return changed_id;
end;
$$;

revoke all on function public.delete_local_guide(bigint, text) from public, anon, authenticated;
grant execute on function public.delete_local_guide(bigint, text) to anon, authenticated;

commit;
