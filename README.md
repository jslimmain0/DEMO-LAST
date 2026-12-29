# FlowLink

**업무 홈**에서 업무를 실행하고, **제작실**에서 같은 워크플로와 실행 페이지를 편집합니다.

## 내 PC에서 시작하기

저장소를 내려받아 압축을 **모두** 풉니다. 아래 파일은 저장소 최상위 폴더에 있습니다.

| 운영체제 | 시작 방법 |
| --- | --- |
| Windows 10·11 x64 | **`Start-Local.cmd`** 를 더블클릭합니다. Node.js 24 이상이나 JDK 21이 없으면 필요한 도구마다 `Y`를 눌러 내려받습니다. |
| macOS·Linux | Node.js 24 이상과 npm, JDK 21을 준비하고 터미널에서 **`sh start-local.sh`** 를 실행합니다. |

첫 빌드에는 인터넷 연결이 필요합니다. **FlowLink 준비 완료**가 뜨면 브라우저에서 업무 홈이 열립니다. 빌드 결과는 `.run/local`에 저장하며 소스가 같으면 다시 사용합니다. Windows 실행기는 다운로드한 도구의 SHA-256을 확인합니다. 시스템 설정이나 다른 앱의 경로는 변경하지 않습니다.

- **바로 실행**하려면 업무 홈에서 **카드 승인 내역 조회 → 실행**을 누릅니다. 주문 번호 `PAY-1048`이 표시됩니다.
- **새 창으로 다시 열려면** 실행 중인 터미널에서 Enter를 누릅니다. 자동으로 열리지 않으면 `L`을 입력하고 Enter를 눌러 30초 동안 한 번만 쓸 수 있는 접속 주소를 받습니다.
- **종료**하려면 터미널에서 Ctrl+C를 누릅니다. 브라우저 탭만 닫으면 서버는 계속 실행됩니다.

## 워크플로를 결제 조회 페이지로 만들기

1. **업무 홈 → 결제 승인번호 조회 → 제작실에서 편집**을 엽니다.
2. **환경 변수 선택 → 서버 공용 환경 → QA**를 선택합니다. 실행 위치는 **내 PC**로 둡니다.
3. 상단 **페이지**를 누릅니다. 주문번호 입력란이 만들어집니다.
4. **실행 결과 → 출력 필드에서 추가**에서 `결제 승인 결과 · approval.approvalNo`를 선택합니다. 표시 이름을 **승인 번호**로 바꿉니다.
5. **페이지 만들기 → 페이지 열기**를 누릅니다. 주문번호 `PAY-1048`을 입력하고 실행하면 모의 승인 번호 **`DEMO-1048`** 이 표시됩니다.

[38초 영상](docs/changes/FlowLink-Page.mp4) · [응답 매핑과 결제 예제](demo-payment-app/README.md) · [백엔드 실행 및 배포](backend/README.md)

## 최초 버전과 비교하기

내려받은 폴더에서 [`docs/changes/index.html`](docs/changes/index.html)을 브라우저로 엽니다. 이미지와 영상은 함께 저장되어 있습니다. 왼쪽에서 **최초** 또는 **작업 직전**을 고르고, 오른쪽에서 노드 설정·페이지·서버 환경·실행 결과를 비교할 수 있습니다.

| 최초 시안 · `896b76b` | 현재 업무 홈 · `b0dbc3b` |
| --- | --- |
| [![최초 워크플로 목록](docs/changes/first-home.jpg)](docs/changes/first-home.jpg) | [![현재 업무 홈](docs/changes/home.png)](docs/changes/home.png) |

최초 시안은 첫 커밋에 저장된 이미지입니다. **작업 직전**은 `816ad37`을 빌드한 화면입니다. 현재 화면은 모의 결제로 실행한 예입니다.

## 로컬 실행 설정

로컬 실행기는 이 PC의 모의 서버(`127.0.0.1:18085`)와 PC 앱(`127.0.0.1:18185`)을 함께 켭니다. 서버 IP 입력이나 회사 계정, Oracle 연결 없이 별도 H2 파일을 사용합니다. **실제 카드 정보나 회사 비밀값을 입력하지 마세요.** 처음에만 결제 예제 세 개와 서버 QA 환경을 준비합니다. 다음 실행에서도 수정하거나 삭제한 상태가 유지됩니다.

| 확인할 항목 | 위치 또는 방법 |
| --- | --- |
| Windows 데이터 | `%LOCALAPPDATA%\FlowLink-Source-Lab` |
| macOS·Linux 데이터 | `~/.local/share/FlowLink-Source-Lab` 또는 `$XDG_DATA_HOME/FlowLink-Source-Lab` |
| 기동 오류 | 데이터 폴더의 `server/startup.log` 및 `desktop/startup.log` |
| 포트 사용 중 | 실행 중인 이전 체험판을 종료한 후 다시 시작 |
| 빌드만 하기 | `Start-Local.cmd --build-only` 또는 `sh start-local.sh --build-only` |
| 추가 옵션 | `--rebuild`는 다시 빌드합니다. `--no-open`은 시작할 때 브라우저를 열지 않습니다. |

Windows에서 내려받은 도구는 기본적으로 데이터 폴더의 `tools`에 둡니다. Java가 설치 경로의 한글을 읽지 못할 수 있어 JDK는 필요에 따라 `%USERPROFILE%\.flowlink-source-lab\tools` 또는 저장소의 `.run\local\tools`를 사용합니다. 다운로드 전에 표시되는 경로를 확인하세요. `java.dll` 오류가 계속되면 JDK 21을 영문 경로에 설치하고 `JAVA_HOME`을 해당 폴더로 지정하세요.

Windows에서 도구를 자동으로 받으려면 Windows 기본 명령인 `curl.exe`, `certutil.exe`, `tar.exe`가 필요합니다. 회사 네트워크에서 다운로드가 제한되면 설치된 Node.js와 JDK를 사용하고 npm 및 Gradle 저장소 접근을 확인하세요.
