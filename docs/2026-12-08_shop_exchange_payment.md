# Shop 환율 및 결제 통화

- `/scheduler`의 관리자 영역에서 Frankfurter 기준 환율을 수동 조회한다. KRW는 1 PHP당 KRW, USD는 1 USD당 PHP로 표시한다. 기준 환율은 최근 영업일 자료이며 실시간 카드 결제 환율이 아니다.
- Shop 적용 환율은 기준 환율과 별도로 입력하며 현재 브라우저의 `localStorage`에 저장된다. 다른 기기와 자동 공유되지 않는다.
- `/sell`에서 Guide 옆의 PHP, USD, KRW 버튼 중 하나를 고른다. PHP가 기본값이다. 장바구니 Amount와 Total은 화면에서만 선택한 통화로 표시한다. 각 항목의 KRW 금액은 PHP 금액에 KRW/PHP를 곱한 뒤 1,000원 단위로 올리고, USD 금액은 PHP 금액을 PHP/USD로 나눈 뒤 1달러 단위로 올린다. 화면의 Total은 올림 처리한 항목 금액의 합이다.
- 이전 버전에서 저장한 USD/PHP(1 미만)는 읽을 때 PHP/USD로 역산한다.
- 판매 저장과 Sell List는 기존 PHP 금액만 사용한다. 선택한 통화, 환율, 환산 금액은 DB에 보내거나 기록하지 않는다.
- 환산 표시만 사용하므로 오프라인 판매 흐름도 기존과 같다.
