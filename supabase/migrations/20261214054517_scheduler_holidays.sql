create table if not exists public.scheduler_holidays (
  holiday_date date primary key,
  name text not null,
  holiday_type text not null check (holiday_type in ('regular', 'special_non_working')),
  scope text not null check (scope in ('national', 'angeles'))
);

alter table public.scheduler_holidays enable row level security;
revoke all on public.scheduler_holidays from anon, authenticated;
grant select on public.scheduler_holidays to anon, authenticated;
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'scheduler_holidays'
      and policyname = 'Anyone can read scheduler holidays'
  ) then
    create policy "Anyone can read scheduler holidays"
      on public.scheduler_holidays for select to anon, authenticated using (true);
  end if;
end;
$$;

insert into public.scheduler_holidays (holiday_date, name, holiday_type, scope) values
  ('2026-11-30', '보니파시오 데이', 'regular', 'national'),
  ('2026-12-08', '성모 마리아 축일 / 앙헬레스 시 설립일', 'special_non_working', 'national'),
  ('2026-12-24', '크리스마스 이브', 'special_non_working', 'national'),
  ('2026-12-25', '크리스마스', 'regular', 'national'),
  ('2026-12-30', '리잘 데이', 'regular', 'national'),
  ('2026-12-31', '연말', 'special_non_working', 'national'),
  ('2027-01-01', '새해 첫날', 'regular', 'national'),
  ('2027-02-06', '음력 설', 'special_non_working', 'national'),
  ('2027-03-25', '성목요일', 'regular', 'national'),
  ('2027-03-26', '성금요일', 'regular', 'national'),
  ('2027-03-27', '성토요일', 'special_non_working', 'national'),
  ('2027-04-09', '용기의 날', 'regular', 'national'),
  ('2027-05-01', '노동절', 'regular', 'national'),
  ('2027-05-07', '호세 아바드 산토스의 날', 'special_non_working', 'angeles'),
  ('2027-06-12', '독립기념일', 'regular', 'national'),
  ('2027-08-21', '니노이 아키노 데이', 'special_non_working', 'national'),
  ('2027-08-30', '국가 영웅의 날', 'regular', 'national'),
  ('2027-11-01', '모든 성인의 날', 'special_non_working', 'national'),
  ('2027-11-02', '위령의 날', 'special_non_working', 'national'),
  ('2027-11-30', '보니파시오 데이', 'regular', 'national'),
  ('2027-12-08', '성모 마리아 축일 / 앙헬레스 시 설립일', 'special_non_working', 'national'),
  ('2027-12-24', '크리스마스 이브', 'special_non_working', 'national'),
  ('2027-12-25', '크리스마스', 'regular', 'national'),
  ('2027-12-30', '리잘 데이', 'regular', 'national'),
  ('2027-12-31', '연말', 'special_non_working', 'national')
on conflict (holiday_date) do nothing;
