alter table public.products
  add column if not exists slim_fix boolean not null default false;

-- Keep existing inventory quantities unchanged; the flag controls display labels only.
create or replace function public.apply_slim_fix(p_code text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.products
  set slim_fix = true
  where code = p_code and slim_fix = false;
  return found;
end;
$$;

revoke all on function public.apply_slim_fix(text) from public;
grant execute on function public.apply_slim_fix(text) to anon, authenticated;
