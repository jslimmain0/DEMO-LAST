# 발표용 결제 애플리케이션

[로컬 실행기](../README.md#내-pc에서-시작하기)를 처음 열면 제작실에 **결제 앱 연동** 폴더 안의 워크플로를 포함해 예제 다섯 개와 모의 서버의 QA 환경이 준비됩니다. 기존 테스트 공간에서는 실행 창에 **M + Enter**를 입력해 결제 폴더만 추가하거나 필요한 JSON을 가져오세요.

[새 워크플로에서 결제 QR까지 영상](../docs/changes/FlowLink-Connect.mp4) · [한국어 자막](../docs/changes/FlowLink-Connect.ko.srt)

## 금액별 결제 확인

[두 카드를 연결하고 되돌리는 31초 영상](../docs/changes/FlowLink-Wiring.mp4) · [한국어 자막](../docs/changes/FlowLink-Wiring.ko.srt)

**제작실 → JSON 파일**에서 [금액별 결제 확인](FlowLink-Payment-Approval.json)을 가져옵니다. **입력 후 실행**을 눌러 경계 금액을 시험해 보세요.

| 결제 금액 | 진행 순서 |
| --- | --- |
| `9800` | 결제 정보 → 완료 |
| `10000` | 결제 정보 → 추가 확인 → 완료. 테스트 확인 번호에 `1234`를 입력합니다. |

**결제 금액 확인** 노드에서 **이상** 옆의 숫자를 바꾸고 **조건 적용**을 누르면 기준이 바뀝니다. 예제는 입력 단계가 달라지는 모습을 보여 줍니다. 확인 번호의 진위를 검사하거나 결제를 요청하지 않습니다.

예제 파일에는 이미 선이 연결돼 있습니다. 영상처럼 직접 연결하려면 가져온 사본에서 **결제 금액 확인 → 추가 확인** 사이의 선을 눌러 **연결 삭제**를 선택합니다. **결제 금액 확인** 아래 초록색 점을 누른 뒤 **추가 확인** 카드를 클릭합니다. 다른 선은 그대로 둡니다.

![금액 조건에 따라 추가 확인을 거치고 다시 합쳐지는 흐름](images/payment-approval.png)

## Mock 폴더와 결제 앱 연결

[50초 사용 영상](../docs/changes/FlowLink-Mock-Folders.mp4) · [한국어 자막](../docs/changes/FlowLink-Mock-Folders.ko.srt) · [결제 앱 연동 폴더 JSON](FlowLink-Payment-App-Folder.json)

### 폴더째 가져와서 실행하기

1. **내 PC → 결제 앱 연동** 폴더를 엽니다. 로컬 실행기에 폴더가 없으면 실행 창에서 **M + Enter**를 누르고 제작실을 새로고침합니다. 직접 가져올 때는 **제작실 → JSON 파일**에서 [FlowLink-Payment-App-Folder.json](FlowLink-Payment-App-Folder.json)을 골라 **폴더 가져오기**를 누릅니다. 워크플로 1개와 HTTP Mock 1개가 같은 폴더에 생깁니다. HTTP Mock이 켜지므로 개인 테스트 공간을 권장합니다.
2. **앱 스킴 결제** 카드의 **실행**을 누릅니다. 결제 금액에 `32000`을 입력하고 **인증 요청**을 누릅니다. 모의 서버는 `User-Agent`에 `Mobile`이 들어 있는 요청에 결제 앱 주소를 반환합니다.
3. [결제 QR](images/payment-app-qr.png)을 눌러 확대하거나 **앱 주소 복사**를 누릅니다. 예제 주소는 `flowlinkpay://approve?order=DEMO-1048&amount=32000`입니다. 가상의 주소이므로 휴대폰에서 결제 앱이 열리지 않아도 됩니다.
4. PC에서 **모의 인증 완료 → 확인**을 누르고 주문 번호와 금액을 확인합니다. 예제는 외부 결제사에 요청을 보내지 않습니다.

### 내 Mock을 같은 폴더에 넣기

워크플로와 Mock은 워크스페이스 안에서 같은 폴더를 씁니다. 제작실의 폴더 카드에서 [**Mock 1**](images/payment-app-home.png)처럼 표시된 개수를 누르면 해당 폴더와 하위 폴더의 Mock이 열립니다. 폴더 안에서는 **Mock 보기**와 **워크플로 보기**로 전환합니다.

![워크플로 보기, 하위 폴더와 서버로 보내기](images/payment-app-folder.png)

- **새 폴더**를 누르면 지금 보고 있는 폴더 아래에 만듭니다. 최상위에 만들려면 먼저 **전체 폴더**를 고릅니다.
- **Mock 옮겨오기**에서 같은 공간의 Mock을 골라 **이동**을 누릅니다. 이미 항목이 있는 폴더에서는 **⋯ → Mock 옮겨오기**를 씁니다. 이름이 같을 때는 현재 폴더와 주소를 확인하세요. [선택 화면 보기](images/payment-app-collect.png)
- 목록에서 Mock 하나의 위치를 바꾸려면 해당 행의 폴더 이름을 누릅니다. 여럿이면 **선택 → 폴더로 이동**을 사용합니다. 폴더만 삭제하면 그 안의 항목과 하위 폴더는 한 단계 위로 옮겨집니다.
- 다른 PC의 JSON을 열 때는 **Mock → 가져오기 → JSON 파일 선택**을 누릅니다. 기존 Mock을 정리할 때는 파일이 필요 없습니다.

### 노드에서 요청 연결하기

1. 워크플로에서 HTTP 또는 TCP 노드를 선택합니다. **실행 위치**가 Mock이 있는 곳과 같은지 확인합니다.
2. [Mock 연결](images/payment-app-connect.png)을 누르고 폴더나 이름으로 찾습니다. [같은 폴더의 Mock](images/payment-app-picker.png)이 먼저 나옵니다. 이미 연결한 경우 버튼 이름은 **Mock 변경**입니다.
3. HTTP에서 경로가 비어 있고 고정 경로가 하나면 메서드와 경로가 같이 입력됩니다. 내가 쓴 경로가 있으면 Mock 이름을 눌러 유지하거나 **경로 선택**으로 교체합니다. `/orders/{id}`처럼 값이 필요한 경로는 직접 채웁니다. TCP는 리스너가 켜진 Mock을 선택한 뒤 프로토콜과 전문을 확인합니다.
4. 실제 서비스에 쓰던 헤더와 본문이 있다면 테스트용 값으로 바꾸고 **저장**합니다. 연결을 해제하려면 **주소 직접 입력**을 누릅니다.

### 폴더를 서버에 보내기

내 PC 앱과 서버를 같은 버전으로 준비하고, 쓰기 권한이 있는 서버 공간에 로그인합니다.

1. 내 PC의 폴더에서 **서버로 보내기**를 누르고 **보낼 곳**과 **대상 폴더**를 정합니다. 서버 폴더에서는 **복사·이동**을 누릅니다.
2. 하위 폴더와 워크플로, Mock 개수를 확인하고 **복사하기**를 누릅니다. **대상 폴더 열기 → 워크플로 보기**에서 다시 실행해 보세요. 원본은 PC에 남습니다. [전송 화면 보기](images/payment-app-transfer.png)
3. 원본까지 정리할 때는 **이동**과 원본 정리 확인란을 선택합니다. 다른 공간으로 이동하면 저장 확인 후 원래 워크플로는 보관되고 원래 폴더와 Mock은 삭제됩니다. 경고가 있거나 원본이 변경된 경우 원본 상태를 확인하세요.
4. 환경 변수, 시크릿, 실행 기록은 폴더와 함께 복사되지 않습니다. 대상에서 쓸 환경을 확인하세요. **Mock 연결**로 지정한 같은 폴더의 Mock은 새 위치에서 다시 연결됩니다. 주소를 직접 입력한 노드와 폴더 밖의 Mock은 별도로 확인하세요.

### 실제 앱 스킴 사용하기

**페이지 → 앱 스킴 QR**에서 대상 HTTP 요청을 선택하고 켭니다. 기본값은 Android입니다. [Android 버튼](images/payment-app-android.png)에서 iPhone 또는 **직접 입력**으로 바꾼 뒤 저장할 수 있습니다. 워크플로의 HTTP 노드 **헤더**에서도 같은 설정을 편집합니다.

- 해당 요청을 내 PC나 서버 실행기에서 보낼 때 선택한 `User-Agent`가 적용됩니다. 일반 HTTP 요청과 다른 노드의 헤더는 그대로입니다. 브라우저 직접 요청은 실행 위치를 먼저 바꿉니다.
- 앱 주소는 `Location`, `appScheme`, 응답 본문 또는 응답에 매핑한 값에서 찾습니다. 특정 필드를 쓰려면 **앱 주소 경로**에 `data.appUrl`처럼 입력합니다. 앱 스킴 모드에서는 실행기가 리디렉션을 자동으로 따라가지 않습니다.
- QR은 PC 화면에서 생성합니다. 실제 휴대폰으로 이어가려면 해당 스킴을 처리하는 앱과 이를 지원하는 스캐너가 필요합니다. QR 스캔만으로 승인이 완료되지 않습니다. 실제 승인 결과는 결제사의 콜백이나 조회 API로 확인하세요. 일회용 인증 주소가 든 QR은 공유하지 마세요.

## 입력 노드로 만든 결제 페이지

[이전 편집 화면으로 본 입력 단계 36초](../docs/changes/FlowLink-Input-Pages.mp4) · [한국어 자막](../docs/changes/FlowLink-Input-Pages.ko.srt)

**제작실 → 단계별 카드 결제 → 페이지**를 엽니다. 카드가 없으면 **제작실 → JSON 파일**에서 [FlowLink-Payment-Steps.json](FlowLink-Payment-Steps.json)을 선택하고 **새 워크플로로 만들기**를 누릅니다. 이 예제는 외부 결제사, 실제 카드 정보, 환경 변수를 사용하지 않습니다.

![결제 정보와 오른쪽 페이지 순서](images/payment-steps-editor.png)

1. **결제 금액 (원)**에 `32000`을 넣고 **체크카드 → 결제 테스트**를 누릅니다. 처음 입력한 금액과 수단은 한 번만 받습니다.
2. **혜택과 영수증**에서 주문 금액을 확인하고 **포인트 적립**과 **발급**을 선택한 뒤 **다음**을 누릅니다. 승인 번호는 `DEMO-1048`입니다.
3. **처음으로**를 누른 뒤 `70000`으로 다시 실행합니다. 이번에는 **추가 인증**에서 **앱 인증 → 확인**을 누릅니다. 앱이 실제로 열리거나 결제가 청구되지는 않습니다.

| 금액 | 진행하는 입력 화면 | 결과에서 보이는 인증 상태 |
|---|---|---|
| 1원 ~ 50,000원 | 결제 정보 → 혜택과 영수증 | 건너뜀 |
| 50,001원 이상 | 결제 정보 → 혜택과 영수증 → 추가 인증 | 완료 |
| 0원 이하 또는 소수 | 첫 화면에서 금액 수정 | 실행 전 |

[워크플로](images/payment-steps-flow.png) · [혜택과 영수증](images/payment-steps-benefits.png) · [추가 인증](images/payment-steps-verification.png) · [실행 결과](images/payment-steps-result.png)

### 단계와 항목 수정

- **워크플로**에서 사용자 입력 노드의 **페이지 편집**을 누르면 해당 단계가 열립니다. **페이지 순서**에서 다른 단계를 선택하거나 상단 화살표로 이동하면 실행 요청 없이 화면을 살펴볼 수 있습니다.
- [결제 수단 편집](images/payment-steps-options.png)에서 표시 이름, 전송 값, 기본값을 바꿀 수 있습니다. 미리보기 항목의 연필이나 오른쪽 **입력 항목**을 누릅니다. **저장**하면 같은 워크플로의 입력 노드에 반영됩니다.
- **결제 금액 (원) → 출력 키**를 펼치면 [금액이 연결된 네 곳](images/payment-steps-links.png)이 표시됩니다. 이름을 누르면 해당 입력 화면이나 워크플로 노드로 이동합니다. 사용자에게 보이는 문구만 바꿀 때는 **표시 이름**을 수정하세요. 출력 키를 직접 바꾸면 연결도 수정해야 합니다.
- **혜택과 영수증 → 안내 문구 → 앞 단계 값 넣기**로 결제 금액을 연결합니다. 미리보기에서 입력한 금액이 다음 단계 안내에 표시됩니다. 실제 실행에는 실행 화면에서 제출한 값을 사용합니다. **입력 제한 (초)**을 비우면 기본 300초가 적용됩니다. 예제의 추가 인증은 120초입니다.
- **실행 결과 → 출력 필드에서 추가**로 결과에 보여줄 값을 고릅니다. 실행 중에는 현재 단계만 입력할 수 있습니다. 중단하거나 제한 시간이 지나면 결과에서 **처음으로**를 누릅니다.

직접 만들 때는 **새 워크플로 → 페이지 → 첫 입력 단계 추가**에서 시작합니다. **이 단계 뒤에 입력 추가**를 누르면 연결이 이어집니다. 여러 연결이 갈라지는 곳은 **워크플로**에서 원하는 경로에 입력 노드를 배치하세요. 입력 순서는 노드 연결에 따라 정해집니다. 기존 시작 입력이 있는 경우에만 첫 입력 노드 앞에 별도 항목이 표시됩니다.

## 결제 수단과 혜택 선택

1. **제작실 → JSON 파일**에서 [FlowLink-Payment-Choices.json](FlowLink-Payment-Choices.json)을 선택하고 **새 워크플로로 만들기**를 누른다.
2. 상단 **페이지**에서 신용카드와 영수증 발급을 선택하고 포인트와 쿠폰을 체크한다.
3. **결제 테스트**를 누르고 실행 중에 뜨는 인증 방법에서 **앱 인증 → 확인**을 누른다. 결제 코드 `01`, 영수증 `Y`, 혜택 `["P","C"]`, 인증 코드 `APP`을 확인한다. 이 예제는 외부 요청을 보내지 않는다.

**페이지 → 시작 입력 → 결제 수단**에서 표시 이름과 전송 값을 바꿀 수 있다. 전송 값을 비우면 표시 이름을 보낸다. 엑셀에서 두 열을 복사해 **여러 개 붙여넣기**로 추가하거나 한 줄에 한 항목씩 넣는다. 선택 목록과 복수 선택은 10개부터 이름·초성·코드로 검색할 수 있다. **워크플로 → 본인 인증**에서도 같은 방식으로 선택지와 필수 여부를 편집한다.

제작실 목록에서 카드의 **실행**을 눌러도 필요한 입력을 받는다. 마지막 단계에서 **실행 결과**에 지정한 네 값을 확인할 수 있다.

## 응답 매핑과 업무 화면

[FlowLink-Payment-Response.json](FlowLink-Payment-Response.json)은 시작 전에 값을 묻지 않는다. 주문 `PAY-1048`의 [모의 승인 응답](mapping/payments/PAY-1048.json)을 `GET`으로 한 번 읽는다. 실제 결제 요청이나 인증 정보는 사용하지 않는다.

제작실에서 **카드 결제 응답 매핑** 카드의 **실행**을 누르면 주문 번호를 확인할 수 있다. 매핑을 바꿀 때는 카드 제목을 눌러 아래 2단계부터 진행한다. 이전 Windows x64 체험판에는 개인 테스트 공간에 결제 예제 두 개가 처음 한 번 준비된다.

처음부터 직접 가져오려면 ZIP의 **Start-Demo.cmd**로 별도 체험 공간을 연다. 실행 중인 체험판은 먼저 종료한다. 앱을 따로 실행하고 모의 응답 파일만 직접 제공하려면 저장소 루트에서 아래 명령을 실행한다. 18085 포트를 사용 중인 체험판과 동시에 실행하지 않는다.

```sh
python3 -m http.server 18085 --bind 127.0.0.1 --directory demo-payment-app/mapping
```

1. 개인 워크스페이스의 **제작실 → JSON 파일**에서 예제를 가져온다.
2. **결제 승인 결과 → 이 노드 테스트**를 누른다. 주문 번호는 이미 출력 필드다. **응답 매핑**의 미매핑 항목에 금액, 상태, 승인 코드, 승인 번호, 환불 가능 여부가 나타난다.
3. `approval.approvalNo`와 `amount`를 각각 추가하거나 **모두 추가**를 누른다. 추가 자체는 요청을 보내지 않는다. 다시 테스트하면 선택한 값을 확인할 수 있다.
4. **페이지 → 실행 결과**에서 승인 번호와 금액을 선택하고 표시 이름을 정한다. **저장**한 뒤 같은 화면에서 **승인 내역 조회**를 누르면 `DEMO-1048`과 `32000`이 표시된다.

## PC 워크플로에서 서버 환경으로 승인 번호 조회하기

[결제 승인번호 조회](FlowLink-Payment-Page.json)는 표시할 결과를 직접 고르는 예제입니다. 새 로컬 실행기에는 서버 환경 **QA**와 이 예제가 들어 있습니다. 회사 서버나 실제 결제 정보는 필요 없습니다.

1. **내 PC → 제작실**에서 **환경 변수 → 서버 공용 환경 → QA**를 고릅니다. 요청은 내 PC에서 보내고 주소만 서버 환경에서 가져옵니다.
2. **결제 승인번호 조회 → 실행**에서 `PAY-1048`을 입력합니다. **응답 값 3개 보기**에서 `approval.approvalNo`의 값 [DEMO-1048](mapping/payments/PAY-1048.json)을 확인합니다.
3. **페이지 결과 설정**에서 `approval.approvalNo`를 선택한 후 표시 이름을 **승인 번호**로 바꿉니다. 기존 응답으로 화면을 확인하고 **페이지 저장**을 누릅니다.
4. 실패 예제를 보려면 주문 번호에 `PAY-EMPTY`를 사용합니다. **실패 단계와 로그 보기**에서 상태 코드 404와 실패한 노드를 확인합니다.

기존 시험 공간에 예제가 없다면 **제작실 → JSON 파일**로 가져옵니다. 시험용 서버 환경이 없다면 **환경 관리 → 서버 공용 → 환경 만들기**에서 `baseUrl`을 `http://127.0.0.1:18085`로 지정합니다. 이 주소는 로컬 시험 서버가 켜진 같은 PC에서만 유효합니다.

## FlowLink 화면으로 결제 테스트하기

기본 예제가 있다면 제작실에서 **카드 결제 승인 시뮬레이션**을 열고 아래 2단계부터 진행한다.

[FlowLink-Payment.json](FlowLink-Payment.json)을 저장한다. PC만으로 실행할 수 있는 모의 결제 예제다. 카드 정보, 외부 결제사, 환경 변수, 별도 서버가 필요 없다.

1. **제작실 → JSON 파일**에서 파일을 선택해 **새 워크플로로 만들기**를 누른다.
2. 상단 **페이지**를 누르면 주문 번호는 텍스트, 결제 금액은 숫자로 설정돼 있다.
3. `PAY-1048`과 `32000`을 넣고 **결제 테스트**를 누른다. 결과에서 모의 승인 번호와 응답 코드를 확인한다.
4. 같은 화면에서 `PAY-1049`와 `70000`으로 다시 실행해 거절 경로를 확인한다.

| 입력 금액(원) | 결제 결과 | 응답 코드 | 승인 번호 |
|---|---|---|---|
| 1~50,000 | 승인 | `0000` | `DEMO-1048` |
| 50,001 이상 | 한도 초과로 거절 | `0051` | 발급 안 됨 |
| 0 이하 또는 소수 | 금액 검증 단계에서 중단 | — | — |

**실행 완료**는 워크플로가 끝났다는 뜻이다. 실제 승인 여부에 해당하는 값은 **결제 결과**에서 확인한다. 한도, 응답 코드, 승인 번호는 이 예제의 고정된 테스트 값이다.

## 결제 서버와 연동하는 시연

아래는 별도 서버와 FlowLink Mock을 연결하는 심화 예제다. [발표 구성과 시연 순서](PRESENTATION.md)를 참고한다.

[외부 IDE에서 사용하는 선택 자료](DEMO-PROMPTS.md)에는 HTTP·TCP Mock 구성과 결제창 연결 절차가 있다.

FlowLink가 테스트할 **결제 API 서버와 별도 결제 프론트 서버**다. Spring Boot 3.3.5 / Kotlin 1.9.25 / Java 21의 두 독립 실행 애플리케이션이며 기존 FlowLink backend/frontend 빌드에 포함하지 않는다. 발표용 가상 연동 규격으로 **현대카드는 HTTP, 신한카드는 TCP**를 사용한다. 실제 카드사 운영 규격을 구현한 것은 아니며, 상대 시스템은 FlowLink Mock으로 준비한다.

```text
demo-payment-app/
  payment-api/  :19080 · 토큰 발급 · 화면 세션 준비 · 결제 인증 · HTTP/TCP 승인
  payment-web/  :19081 · 토큰 복호화 · 결제 화면 · 브라우저 returnUrl 폼 POST

가맹점 역할의 FlowLink → API 서버에서 토큰 발급
  → 가맹점 암호화 플러그인 → 프론트 서버 POST /pay
  → 프론트 서버 복호화 → API 서버 화면 세션 준비
  → 카드 선택 → 프론트 서버 → API 서버 결제 인증
  → 인증 결과 수신 → 브라우저 페이지가 returnUrl로 폼 POST
  → FlowLink가 API 서버 승인 호출
       ├─ 현대카드 선택 → 현대카드 HTTP Mock → 결과 검증
       └─ 신한카드 선택 → 신한카드 TCP Mock → 결과 검증
```

각 애플리케이션은 자신의 JAR·설정·Spring Boot 진입점을 가진다. API 서버에는 결제 HTML·JS·복호화 키가 없다.

## 실행

Java 21을 사용한다. Gradle Wrapper를 동봉했으며 처음 빌드할 때 의존성을 다운로드한다.

첫 번째 터미널 — API 서버:

```powershell
cd demo-payment-app
$env:JAVA_HOME="C:\Users\jslim\.jdks\corretto-21.0.10"
.\gradlew.bat :payment-api:bootRun
```

두 번째 터미널 — 프론트 서버:

```powershell
cd demo-payment-app
$env:JAVA_HOME="C:\Users\jslim\.jdks\corretto-21.0.10"
.\gradlew.bat :payment-web:bootRun
```

- API 상태: `http://127.0.0.1:19080/health`
- 프론트 상태: `http://127.0.0.1:19081/health`
- 프론트 시작 화면: `http://127.0.0.1:19081/`
- 종료: 실행한 터미널에서 `Ctrl+C`
- 검사·JAR 생성: 같은 디렉토리에서 `.\gradlew.bat test bootJar`
- API JAR: `payment-api/build/libs/demo-payment-api.jar`
- 프론트 JAR: `payment-web/build/libs/demo-payment-web.jar`
- Linux/macOS: `bash gradlew :payment-api:bootRun`, 별도 터미널에서 `bash gradlew :payment-web:bootRun`

`payment-api/src/main/resources/application.yml`의 `demo.hyundai-http-base-url`, `demo.shinhan-tcp-host`, `demo.shinhan-tcp-port`를 실제 FlowLink Mock 주소로 바꾸고 API 서버를 재시작한다. 기본 현대카드 HTTP 주소는 `http://127.0.0.1:18080/mock/demo-hyundai`, 신한카드 TCP 포트는 `19090`이다. Windows 앱의 개인 Mock을 쓰면 HTTP 주소를 해당 개인 앱 주소로 바꾼다.

프론트의 설정은 `payment-web/src/main/resources/application.yml`이다. `demo-web.payment-api-base-url`은 API 서버 주소, `demo-web.token-key-base64`는 가맹점 암호화와 동일한 키다. API 서버의 `demo.payment-page-url`은 프론트의 `/pay` 주소이며 토큰 발급 응답에 포함된다. 포트 변경 시 해당 주소들도 함께 바꾼다.

빌드한 JAR의 설정은 명령행이나 환경변수로도 덮어쓸 수 있다.

```powershell
& "$env:JAVA_HOME\bin\java.exe" -jar payment-api\build\libs\demo-payment-api.jar --demo.hyundai-http-base-url=http://127.0.0.1:18080/mock/demo-hyundai --demo.shinhan-tcp-host=127.0.0.1 --demo.shinhan-tcp-port=19090
# 다른 터미널
& "$env:JAVA_HOME\bin\java.exe" -jar payment-web\build\libs\demo-payment-web.jar --demo-web.payment-api-base-url=http://127.0.0.1:19080
```

앱은 PC 루프백에만 바인딩한다. 중앙 공용·팀 워크플로에서 PC의 데모 서버를 호출하려면 해당 HTTP 노드를 **내 PC 실행**으로 설정한다. 플러그인은 공용·팀 중앙 서버에서 실행한다. 중앙 서버가 다른 컴퓨터라면 Mock 주소와 콜백 호스트도 그 컴퓨터 주소로 지정한다.

발표 데이터는 프로세스 메모리에 최대 500건 보관한다. 서버를 재시작하면 주문·토큰·결제 이력이 초기화된다. 샘플 키와 카드번호는 테스트용이다.

## 실제 시연 순서

1. 현대카드 HTTP Mock을 만든다.
2. `cardIssuer: HYUNDAI`로 API 정상·거절 시나리오를 실행한다. 결제 화면에서도 현대카드를 선택해 전체 흐름을 보여 준다. **이때 신한카드 TCP Mock은 없어도 된다.**
3. HTTP 시연 중 또는 이후 신한카드 TCP 전문·Mock을 준비한다.
4. 같은 API 시나리오의 `cardIssuer`를 `SHINHAN`으로 바꾸거나, 같은 결제 화면에서 신한카드를 선택해 TCP 전문·로그를 보여 준다.

### API 시나리오

`토큰 발급 → 결제 준비(카드번호 포함) → 승인 → ASSERT`

승인 API는 **선택한 카드사 한 곳만** 호출한다. `HYUNDAI`는 HTTP 승인, `SHINHAN`은 TCP 승인이다. 현대카드는 TCP를 호출하지 않고, 신한카드는 HTTP를 호출하지 않는다. 선택한 카드사의 Mock이 준비되지 않았으면 연동 오류를 반환한다.

### 결제 화면 시나리오

`토큰 발급(returnUrl 포함) → 가맹점 암호화(변환) → FORM → WAIT → 승인 → ASSERT`

1. 토큰 발급 요청의 `returnUrl`에는 WAIT 노드의 `{{ url@대기노드ID }}`를 연결한다.
2. 발급된 `token`을 가맹점용 플러그인의 입력으로 전달한다. 키도 **입력 포트**로 연결한다.
3. FORM 노드에서 **프론트 서버** `http://127.0.0.1:19081/pay`로 POST한다. 폼 필드 `encryptedToken`에는 플러그인의 암호화 결과를 넣는다.
4. 프론트 서버가 토큰을 복호화하고, **API 서버**에 평문 토큰으로 화면 세션을 준비한 뒤 화면을 연다. 평문 토큰으로는 프론트 화면을 열 수 없다.
5. 화면에서 현대카드(HTTP) 또는 신한카드(TCP)의 정상·거절 시나리오 카드를 선택하고 결제 요청을 보낸다.
6. 브라우저가 프론트 서버에 카드 선택을 보내고, 프론트 서버는 API 서버의 `/api/payments/complete`로 결제 인증을 요청한다. API는 `authenticated: true`, `returnUrl`, `callbackFields`를 반환한다. **API·프론트 서버는 returnUrl로 HTTP 요청을 보내지 않는다.** 페이지의 `pay.js`가 인증 결과를 숨김 폼 필드로 채워 `returnUrl`에 `application/x-www-form-urlencoded` POST submit한다. 팝업은 콜백 응답 페이지로 이동한다. **`code: READY`는 인증 접수 결과이며 최종 승인은 아니다.**
7. WAIT 출력의 `paymentId`로 승인 API를 호출한다. 외부 HTTP·TCP 결과를 ASSERT로 확인한다.

콜백 호스트는 `demo.allowed-callback-hosts`에 정확한 호스트명/IP를 등록한다. 기본은 루프백만 허용한다. 콜백 URL은 **브라우저에서 접근 가능**해야 하며 팝업도 허용한다. 결제 페이지의 CSP는 토큰에 저장된 returnUrl의 origin으로 폼 제출을 허용한다. API 인증 실패는 페이지에서 재시도할 수 있다. 폼 제출 후 콜백 수신 성공 여부는 가맹점/WAIT에서 확인하며, API는 `callbackDelivered` 같은 전달 완료 상태를 기록하지 않는다. 인증된 카드 선택은 고정되고 같은 요청 재시도는 같은 인증 필드를 반환한다. 완료된 승인은 재요청 시 같은 결과를 반환한다. HTTP·TCP 승인 응답을 받지 못하면 결과를 `UNKNOWN`으로 보관하고 자동 재승인하지 않는다.

## API 규격

모든 API POST 본문은 `application/json`이다. `/pay`는 폼의 `application/x-www-form-urlencoded`도 받는다. 오류는 HTTP 4xx/5xx와 `{ "code": "...", "message": "..." }`로 반환한다.

| 서버 | API | 요청 | 성공 응답 |
|---|---|---|---|
| API :19080 | `POST /api/tokens` | `merchantId`, `orderId`, 정수 `amount`, 선택 `returnUrl` | 201: `token`, `expiresAt`, `paymentUrl` |
| API :19080 | `POST /api/payments/prepare` | `token`, 선택 `cardIssuer`+`cardNumber` | 화면 세션: `paymentId`, `pageKey`, `returnUrl`, `hasReturnUrl`, `status`, `amount` 등 |
| 프론트 :19081 | `POST /pay` | `encryptedToken` | 프론트 서버에서 복호화한 뒤 결제 HTML |
| 프론트 :19081 | `POST /api/payments/complete` | 화면의 `paymentId`, `pageKey`, `cardIssuer`, `cardNumber` | API 서버 결제 인증 결과를 페이지로 전달 |
| API :19080 | `POST /api/payments/complete` | `paymentId`, `pageKey`, `cardIssuer`, `cardNumber` | `status: AUTHENTICATED`, `authenticated`, `returnUrl`, `callbackFields` |
| API :19080 | `POST /api/payments/approve` | `paymentId` | `status`, `code`, `stage`, `approvalNo` 등 |
| API :19080 | `GET /api/payments/{paymentId}` | 없음 | 현재 결제 상태 |

토큰 발급 예시:

```json
{
  "merchantId": "DEMO_SHOP",
  "orderId": "ORDER_001",
  "amount": 10000
}
```

API만 테스트할 때 결제 준비 예시:

```json
{
  "token": "토큰 발급 응답값",
  "cardIssuer": "HYUNDAI",
  "cardNumber": "1111222233334444"
}
```

카드번호를 전달할 때 `cardIssuer`도 함께 전달한다. 값은 `HYUNDAI` 또는 `SHINHAN`이다. 정상 승인 시 `status: APPROVED`, `code: 0000`, 현대카드는 `stage: HTTP`, 신한카드는 `stage: TCP`를 검증한다. Mock의 예상 거절이면 HTTP 200과 `status: DECLINED`를 반환한다. 연동 장애는 HTTP 502, 이후 같은 주문 재승인은 HTTP 409다.

## 현대카드 HTTP Mock 규격

HTTP Mock을 직접 만드는 시연에 쓰는 간단한 규격이다. 현대카드를 선택하면 결제 서버가 `demo.hyundai-http-base-url` 뒤에 `/authorize`를 붙여 JSON POST한다. 요청은 결제번호·카드번호·금액 세 필드, 응답은 결과코드·승인번호 두 필드만 사용한다.

**카드사 HTTP/TCP 연동에는 암복호화·서명 필드가 없다.** 암복호화는 앞의 결제창 토큰 전달 단계에서만 시연한다.

```json
{
  "paymentId": "000000000001",
  "cardNumber": "1111222233334444",
  "amount": 10000
}
```

FlowLink HTTP Mock의 경로는 `POST /authorize`다.

- 기본 응답: HTTP 200, JSON `{ "responseCode": "0000", "approvalNo": "HYUN0001" }` → 현대카드 승인 완료.
- 조건 응답: 예를 들어 `body.cardNumber == 9999000011112222`이면 HTTP 200, JSON `{ "responseCode": "1001", "approvalNo": "" }` → 현대카드 승인 거절.
- HTTP 500·지연·잘못된 JSON: 연동 오류 확인용.

## 신한카드 TCP 전문 규격

기준 정의는 `card-protocol.json`이며 FlowLink의 `ProtocolSpec` 형식이다. 전문 작성에 참고하거나 프로토콜 편집기에 사용한다. ASCII, 길이 접두사 4바이트는 자기 자신을 제외한다. 오프셋은 0부터 시작한다.

| 요청 필드 | 오프셋 | 길이 | 값 |
|---|---:|---:|---|
| length | 0 | 4 | `0054` |
| messageType | 4 | 4 | `AUTH` |
| paymentId | 8 | 12 | 숫자, 왼쪽 0 패딩 |
| cardNumber | 20 | 16 | 숫자 |
| amount | 36 | 10 | 숫자, 왼쪽 0 패딩 |
| merchantId | 46 | 12 | ASCII, 오른쪽 공백 패딩 |

| 응답 필드 | 오프셋 | 길이 | 값 |
|---|---:|---:|---|
| length | 0 | 4 | `0028` |
| messageType | 4 | 4 | `RESP` |
| paymentId | 8 | 12 | 요청의 paymentId |
| responseCode | 20 | 4 | `0000`: 정상, `1001`: 승인 거절 |
| approvalNo | 24 | 8 | 정상 예: `DEMO0001`, 거절: 공백 8자리 |

신한카드 TCP Mock은 이 프로토콜을 참조하고 `demo.shinhan-tcp-port` 포트에서 수신하도록 만든다. 응답 필드는 다음처럼 설정한다.

```json
{
  "messageType": "RESP",
  "paymentId": "{{ paymentId@req }}",
  "responseCode": "0000",
  "approvalNo": "DEMO0001"
}
```

거절 규칙은 `cardNumber == 9999000011112222` 조건에 `responseCode: 1001`, `approvalNo: ""`를 설정하고 기본 정상 규칙보다 위에 둔다. 화면 카드 이름만으로 거절되지 않으며 **실제 Mock 응답 규칙이 결과를 결정한다.**

## 가맹점 암호화 플러그인 규격

복호화 구현은 **프론트 애플리케이션**의 `payment-web/src/main/kotlin/com/flowlink/demoweb/TokenCrypto.kt`에 있다. 이를 읽고 호환되는 FlowLink 플러그인을 작성하면 된다.

- 알고리즘: AES-256-GCM
- 키: 프론트 `application.yml`의 `demo-web.token-key-base64`를 **표준 Base64로 디코딩한 32바이트**. 같은 문자열을 중앙 시크릿 `demo_token_key`에 넣는다. API 서버에는 이 키를 설정하지 않는다.
- IV: 암호화마다 새로 생성하는 난수 12바이트
- 인증 태그: 16바이트, AAD 없음
- 평문: 발급받은 토큰의 UTF-8 바이트
- 출력: `base64url(IV).base64url(ciphertext).base64url(tag)`, Base64URL의 `=` 패딩 없음
- 입력 포트: `token`, `keyBase64`; 출력 포트 예: `encryptedToken`
- 변환 노드 위치: **토큰 발급 뒤, FORM 앞**. 토큰 발급 요청을 암호화하는 구조가 아니다.

Java/Kotlin의 `AES/GCM/NoPadding`은 암호화 결과 뒤에 태그 16바이트가 붙으므로, 마지막 16바이트를 분리해 세 번째 구간에 넣는다. 키를 플러그인 설정값에 고정하지 말고 입력 포트로 받아 `{{ demo_token_key@secret }}`를 연결한다.

## 검증 범위

`gradlew test`는 API·프론트 각 Spring Boot 서버를 테스트한다. API 검사는 인증 결과·카드 선택 고정·서버 콜백 미전송·카드사별 HTTP/TCP 분기·거절·연동 실패·동시 승인을 확인한다. **TCP 리스너를 종료한 상태에서 현대카드 승인 성공**, **현대카드 HTTP 장애 중 신한카드 승인 성공**도 확인한다. 프론트 검사는 암호문 변조·평문 거부, 별도 API 전달, returnUrl 폼·HTML 이스케이프·CSP 및 API 장애 처리를 확인한다. 실제 FlowLink 데이터·앱·MCP·IDE 설정은 변경하지 않는다.
