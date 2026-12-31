begin;

-- Use the same password checked by AdminLoginModal. The digest is already
-- shipped in that client for the existing admin login; no separate DB row is required.
create or replace function app_private.check_existing_admin_password(p_password text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  crypto_schema text;
  candidate text;
begin
  if p_password is null or p_password = '' then return false; end if;
  select n.nspname into crypto_schema
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';
  if crypto_schema is null then return false; end if;
  execute pg_catalog.format('select pg_catalog.encode(%I.digest($1, ''sha256''), ''hex'')', crypto_schema)
    into candidate using p_password;
  return candidate = 'd346d925ff46a6e25fbda8801b37235bc2460ef13291b565312099c4b18c6e66';
end;
$$;
revoke all on function app_private.check_existing_admin_password(text) from public, anon, authenticated;

create or replace function public.set_shop_exchange_rates(
  p_krw_per_php numeric, p_php_per_usd numeric, p_password text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_krw_per_php is null or p_php_per_usd is null
     or p_krw_per_php <= 0 or p_php_per_usd <= 0
     or p_krw_per_php > 999999 or p_php_per_usd > 999999 then
    raise exception 'Invalid exchange rates' using errcode = '22023';
  end if;
  if not app_private.check_existing_admin_password(p_password) then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '28000';
  end if;
  update public.shop_exchange_rates
  set krw_per_php = p_krw_per_php, php_per_usd = p_php_per_usd, updated_at = pg_catalog.now()
  where id = true;
end;
$$;

create or replace function public.manage_company_guide(
  p_action text, p_password text, p_guide_id bigint default null, p_name text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  cleaned_name text;
  normalized text;
  changed_id bigint;
begin
  if not app_private.check_existing_admin_password(p_password) then
    raise exception 'ADMIN_AUTH_REQUIRED' using errcode = '28000';
  end if;
  if p_action = 'create' then
    cleaned_name := pg_catalog.btrim(pg_catalog.regexp_replace(p_name, '\s+', ' ', 'g'));
    normalized := pg_catalog.lower(pg_catalog.regexp_replace(cleaned_name, '[\s.]', '', 'g'));
    if p_guide_id is not null or cleaned_name is null or pg_catalog.length(cleaned_name) < 2
       or pg_catalog.length(cleaned_name) > 80 or normalized = '' then
      raise exception 'INVALID_GUIDE_NAME' using errcode = '22023';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(normalized));
    if exists (
      select 1 from public.guides
      where guide_type = 'regular'
        and pg_catalog.lower(pg_catalog.regexp_replace(name, '[\s.]', '', 'g')) = normalized
    ) then
      raise exception 'GUIDE_NAME_EXISTS' using errcode = '23505';
    end if;
    insert into public.guides (name, normalized_name, guide_type, is_active, commission_enabled)
    values (cleaned_name, normalized, 'regular', true, true)
    returning id into changed_id;
  elsif p_action in ('deactivate', 'restore', 'delete') then
    if p_name is not null or p_guide_id is null then
      raise exception 'INVALID_GUIDE_ACTION' using errcode = '22023';
    end if;
    if p_action = 'delete' and exists (
      select 1 from public.get_guide_unsettled_balances()
      where guide_id = p_guide_id and unsettled_amount > 0
    ) then
      raise exception 'GUIDE_HAS_UNSETTLED_BALANCE' using errcode = '22023';
    end if;
    update public.guides
    set is_active = (p_action = 'restore'),
        deleted_at = case when p_action = 'delete' then pg_catalog.now() else deleted_at end
    where id = p_guide_id and guide_type = 'regular' and deleted_at is null
      and (p_action <> 'restore' or is_active = false)
    returning id into changed_id;
    if changed_id is null then
      raise exception 'GUIDE_NOT_FOUND' using errcode = '22023';
    end if;
  else
    raise exception 'INVALID_GUIDE_ACTION' using errcode = '22023';
  end if;
  return changed_id;
end;
$$;

revoke all on function public.set_shop_exchange_rates(numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.set_shop_exchange_rates(numeric, numeric, text) to anon, authenticated;
revoke all on function public.manage_company_guide(text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.manage_company_guide(text, text, bigint, text) to anon, authenticated;

commit;
