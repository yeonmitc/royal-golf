# Shop 환율 공유 저장 설정

Royal Golf 프로젝트 `hlhaxbpqkuovtolrhcnh`의 SQL Editor에서
`supabase/migrations/20261208073449_shop_rate_admin_save.sql` 전체를 실행한다.
기존 24 KRW/PHP, 60 PHP/USD 행은 유지된다.

다음 SQL의 **첫 줄에 있는** `비밀번호를_여기에_입력하세요`만 원하는 비밀번호로 바꿔
같은 SQL Editor에서 한 번 실행한다. 아래 SQL에서 바꿀 곳은 한 군데뿐이다.
이 비밀번호는 저장소나 앱 코드에 넣지 않는다.

```sql
do $$
declare
  new_password text := 'proshoproot1234';
  crypto_schema text;
  new_hash text;
begin
  select n.nspname into crypto_schema
  from pg_catalog.pg_extension e
  join pg_catalog.pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pgcrypto';

  execute pg_catalog.format(
    'select %I.crypt($1, %I.gen_salt(''bf'', 12))',
    crypto_schema, crypto_schema
  ) into new_hash using new_password;

  insert into app_private.shop_rate_admin_secret (id, password_hash)
  values (true, new_hash)
  on conflict (id) do update set password_hash = excluded.password_hash;
end;
$$;

```

저장 버튼에서 이 비밀번호를 입력한다. 일반 직원과 다른 기기는 공개 읽기 권한으로
같은 환율을 본다. 판매 DB의 PHP 금액 저장 방식은 변경하지 않는다.
