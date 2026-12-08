begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.shop_exchange_rates (
  id boolean primary key default true check (id = true),
  krw_per_php numeric(12, 6) not null check (krw_per_php > 0),
  php_per_usd numeric(12, 6) not null check (php_per_usd > 0),
  updated_at timestamptz not null default now()
);

alter table public.shop_exchange_rates enable row level security;
revoke all on public.shop_exchange_rates from anon, authenticated;
grant select on public.shop_exchange_rates to anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'shop_exchange_rates'
      and policyname = 'Anyone can read shop exchange rates'
  ) then
    create policy "Anyone can read shop exchange rates"
      on public.shop_exchange_rates for select
      to anon, authenticated using (true);
  end if;
end;
$$;

insert into public.shop_exchange_rates (id, krw_per_php, php_per_usd)
values (true, 24, 60)
on conflict (id) do nothing;

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

create table if not exists app_private.shop_rate_admin_secret (
  id boolean primary key default true check (id = true),
  password_hash text not null
);
alter table app_private.shop_rate_admin_secret enable row level security;
revoke all on app_private.shop_rate_admin_secret from public, anon, authenticated;

create or replace function public.set_shop_exchange_rates(
  p_krw_per_php numeric,
  p_php_per_usd numeric,
  p_password text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  stored_hash text;
  crypto_schema text;
  candidate_hash text;
begin
  if p_krw_per_php is null or p_php_per_usd is null
     or p_krw_per_php <= 0 or p_php_per_usd <= 0
     or p_krw_per_php > 999999 or p_php_per_usd > 999999 then
    raise exception 'Invalid exchange rates' using errcode = '22023';
  end if;

  select password_hash into stored_hash
  from app_private.shop_rate_admin_secret
  where id = true;

  select n.nspname into crypto_schema
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';

  if stored_hash is null or p_password is null or crypto_schema is null then
    raise exception 'Invalid password' using errcode = '28000';
  end if;

  execute pg_catalog.format('select %I.crypt($1, $2)', crypto_schema)
    into candidate_hash using p_password, stored_hash;
  if candidate_hash is distinct from stored_hash then
    raise exception 'Invalid password' using errcode = '28000';
  end if;

  update public.shop_exchange_rates
  set krw_per_php = p_krw_per_php,
      php_per_usd = p_php_per_usd,
      updated_at = now()
  where id = true;
end;
$$;

revoke all on function public.set_shop_exchange_rates(numeric, numeric, text) from public;
grant execute on function public.set_shop_exchange_rates(numeric, numeric, text) to anon, authenticated;

commit;
