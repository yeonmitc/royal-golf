# Shop 환율 및 결제 통화

- `/scheduler`의 관리자 영역을 열면 Frankfurter 기준 환율을 조회한다. 새로고침은 입력칸 위의 기준 환율 표시만 갱신하며 저장한 Shop 환율은 변경하지 않는다. KRW는 1 PHP당 KRW, USD는 1 USD당 PHP로 표시한다. 기준 환율은 최근 영업일 자료이며 실시간 카드 결제 환율이 아니다.
- Shop 적용 환율은 기준 환율과 별도로 Supabase `shop_exchange_rates`의 단일 행에 저장한다. 모든 기기는 같은 행을 읽으며 브라우저 `localStorage`는 오프라인 캐시로만 사용한다.
- 비관리자 `/scheduler`에는 제목 옆에 공유 Shop 환율을 표시하고 `Staff: view only` 문구는 표시하지 않는다. 기준 환율 새로고침은 Shop 환율을 변경하지 않는다.
- 관리자 저장은 별도 비밀번호를 다시 입력받고 `set_shop_exchange_rates` 함수가 서버에서 검증한 뒤 갱신한다. 공개 키에는 테이블 직접 쓰기 권한을 주지 않는다.
- `/sell`에서 Guide 옆의 PHP, USD, KRW 버튼 중 하나를 고른다. PHP가 기본값이다. 장바구니 Amount와 Total은 화면에서만 선택한 통화로 표시한다. 각 항목의 KRW 금액은 PHP 금액에 KRW/PHP를 곱한 뒤 1,000원 단위로 올리고, USD 금액은 PHP 금액을 PHP/USD로 나눈 뒤 1달러 단위로 올린다. 화면의 Total은 올림 처리한 항목 금액의 합이다.
- 이전 버전에서 저장한 USD/PHP(1 미만)는 읽을 때 PHP/USD로 역산한다.
- 판매 저장과 Sell List는 기존 PHP 금액만 사용한다. 선택한 통화, 환율, 환산 금액은 DB에 보내거나 기록하지 않는다.
- 환산 표시만 사용하므로 오프라인 판매 흐름도 기존과 같다.
