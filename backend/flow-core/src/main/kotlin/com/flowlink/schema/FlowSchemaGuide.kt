package com.flowlink.schema

object FlowSchemaGuide {
    val TEXT: String = """
## FlowGraph SHAPE
{"name": "<optional>", "resourceWorkspaceId":"public", "layoutDirection":"LR", "nodes": [Node...], "edges": [Edge...]}
- layoutDirection is a display setting: LR=left→right, TB=top→bottom with matching connection handles. Preserve it when editing. New MCP graphs use TB and the MCP layout guide; these field examples do not override that guide.
- resourceWorkspaceId="public": 서버 공통 시크릿·프로토콜·플러그인을 참조한다. 내 PC에 저장한 흐름도 사용할 수 있다.
  새 MCP 흐름은 이 선택이 기본이다. 기존 흐름 수정은 현재 metadata를 유지하며, 기존에 없는 값을 자동 추가해 개인·팀 자원 참조를 바꾸지 않는다.
  기존 정의를 공통 카탈로그로 자동 복사하지 않는다. 전환할 때 protocol_list/plugin_list의 공통 id를 먼저 확인한다.

## 저장 위치·환경 출처·실행 위치
- target/workspace는 흐름과 Mock의 저장 위치(local=내 PC H2, server=서버 공간)다. 시크릿·프로토콜·플러그인 목록은 서버 public 공통 하나다.
- flow_run/node_run/suite_run의 envSource="local"|"server"와 envName으로 실행 환경 하나를 선택한다. 같은 이름이어도 출처가 다르면 별개이며 자동 병합하지 않는다.
  신규 공통 자원 흐름의 envSource 생략은 target, 기존 metadata 없는 흐름은 이전 workspace 환경을 유지한다. 없는 환경·조회 실패는 다른 환경으로 대체하지 않는다.
- 내 PC 환경으로 공통 자원을 실행하면 중앙 공통 시크릿만 사용한다. 서버의 같은 이름 환경 시크릿을 자동 선택하지 않는다.
  서버 환경을 선택하면 해당 서버 환경 시크릿을 공통 위에 적용한다. 시크릿 원문·서버 계정·resourceIdentity를 graph에 넣지 않는다.
- PC가 보낸 요청 본문은 디버깅에 표시되지만 시크릿은 가린다. 실제 전송 값은 유지하고 서버/PC 경계의 허용 출력 정책은 유지한다.

## 워크플로 페이지
- flow_get(view=page)로 입력 순서와 결과 후보를 읽는다. flow_update(id,page={})로 시작 노드에 workScreen을 만든다.
- 페이지의 단계는 연결된 input 노드에서 온다. waitFields를 workScreen.fields에 다시 넣지 않는다. 기존 @input만 유지한다.
- 입력 형식은 string, textarea, date, boolean, json, number, select, radio, multiselect 중 하나다.
  숫자 예시 {"key":"amount","label":"결제 금액","type":"number","min":1,"integer":true,"required":true}
  선택 예시 {"key":"method","label":"결제 수단","type":"radio","options":[{"label":"카드","value":"01"},{"label":"계좌","value":"02"}]}
  단일 선택은 문자열 코드, 복수 선택은 코드 배열로 execution_resume에 전달한다. 코드가 없으면 이름을 쓴다.
- 앱 스킴은 HTTP 노드에 appScheme={"responseKey":"data.appUrl"}로 지정한다. 처음에는 Android이며 userAgent로 바꿀 수 있다.
  브라우저 요청은 지원하지 않는다. 앱 승인과 QR 확인은 실행 화면에서 한다. 페이지 크기는 바꾸지 않는다.
- workScreen.results는 [{"node":"pay","key":"approvalNo","label":"승인 번호"}] 형태다. 시크릿 경로를 결과에 넣지 않는다.
  결제 예시와 부분 편집은 flowlink_guide(topic=page), 실행 당시의 페이지 결과는 execution_get(view=page)로 확인한다.

Edge: {"id":"e1", "from":"<nodeId>", "to":"<nodeId>", "fromPort":"out"}
- fromPort default "out" → OMIT for normal nodes. IF node: two edges with "true" and "false".
  SWITCH node: fromPort = a track id from switchPorts[].id.
- Never use {source,target}. Only {id,from,to,fromPort}.

Node common keys: {"id","name","type","cat","x","y"}
- id: unique, MUST match [A-Za-z0-9_-]+ (no spaces/brackets) so it is token-referenceable. Use short ids.
- type: one of start end set if assert switch http form wait input transform tcp note group
- cat: same as type EXCEPT http uses "generic". Include it.
- x,y: canvas coords. For LR, leave at least 264px horizontally between 230px cards, baseline y≈180.
  Branches fan vertically ±90 (true→y≈100, false→y≈280).

## RULES
- START is mandatory and the ONLY entry point. Exactly one START, leftmost. Nodes not reachable from
  START via edges are SKIPPED (won't run). Always wire START → ... → END.
- Tokens resolve values at run time: {{ key@nodeId }} = output "key" of that node (PREFERRED form).
  {{ key }} = nearest upstream. Special sources: {{ name@env }} (환경변수),
  {{ name@secret }} (시크릿 볼트), {{ url@waitNodeId }} (wait 노드 콜백 수신 URL, wait 앞 노드에서도 사용 가능),
  {{ httpStatus@httpNodeId }} (HTTP 상태코드).
- Mixed text ok: "https://api.x.com/{{ id@n1 }}/detail".
- HTTP/TCP can set executionAgent="local" (installed PC) or "server" per node. SET/IF/ASSERT/SWITCH always calculate in the workflow environment; never set executionAgent, agentEnvironment, agentWorkspaceId, agentMock or agentOutputs on them. 공통 자원을 선택한 TRANSFORM은 개인 흐름에서도 중앙 서버 public에서 실행하고 흐름의 envSource 환경을 사용한다. Never set an execution destination on TRANSFORM. 기존 metadata 없는 흐름은 기존 workspace 자원 계약을 유지한다.
  Omission follows the workflow workspace. Keep reqMode="server" for both native agent choices;
  reqMode="client" means legacy browser fetch and is not the PC agent.
  보통 실행 도구의 envSource+envName만 선택한다. 기존 agentEnvironment는 노드 목적지 환경을 별도 지정하는 override이며 agentWorkspaceId는 위임할 서버 공간이다. 공통 자원 lookup은 resourceWorkspaceId="public"을 따른다.
  agentMock names a Mock slug at the destination, agentOutputs lists fields allowed to cross the boundary.
  Never copy secret values into graph literals. Use {{ name@secret }}. 공통 자원을 쓰는 PC 실행기는 필요한 시크릿만 로그인한 서버에서 받아 사용하며 스크립트 코드는 PC로 보내지 않는다. TCP 정의와 승인 코덱 버전을 함께 고정한다.
  A personal workflow stays in PC H2 even when it contains server nodes. Team workflows stay on the server.
  WAIT callback listeners and Mock listeners follow their owning workspace (personal=PC, team/public=server).
- SpEL for if/assert conditions: only comparisons/logic/arithmetic and string "+" — NO method calls
  (.contains 등 금지). Strings quoted: {{ code@n }} == '0000'. Numbers/bools bare: {{ ok@n }} == true.

## NODE FIELDS (examples)
set: {"id":"s1","type":"set","cat":"set","x":260,"y":180,"vars":[{"id":"v1","key":"orderId","value":"ORD-1","secret":false}]}
if: {"id":"if1","type":"if","cat":"if","x":700,"y":180,"condition":"{{ code@w1 }} == '0000'"}  // edges true/false
assert: {"id":"a1","type":"assert","cat":"assert","x":700,"y":180,"condition":"{{ httpStatus@h1 }} == 200"}
switch: {"id":"sw1","type":"switch","cat":"switch","x":480,"y":180,"switchPorts":[{"id":"1","label":"실제"},{"id":"2","label":"Mock"}],"switchActive":"1"}
http: {"id":"h1","type":"http","cat":"generic","x":480,"y":180,"method":"POST","baseUrl":"http://host/api","path":"/orders","bodyType":"json","respType":"json","reqMode":"server","charset":"UTF-8","fields":{"params":[],"headers":[{"id":"h","key":"Authorization","value":"Bearer {{ token@login }}"}],"body":[{"id":"b1","key":"qty","value":"2","type":"number"}]},"outputs":[{"key":"orderId","type":"string"}]}
   method: GET/POST/PUT/PATCH/DELETE/HEAD. bodyType: json|urlencoded|xml|raw. respType: json|xml|urlencoded|query|text|binary.
   Declare response keys you reference in outputs[]. GET/HEAD ignore body. fields ALWAYS has params/headers/body arrays.
form: {"id":"f1","type":"form","cat":"form","x":480,"y":180,"formAction":"http://host/pay","formMethod":"POST","formDisplay":"popup","fields":{"params":[],"headers":[],"body":[{"id":"b1","key":"returnUrl","value":"{{ url@w1 }}"}]},"outputs":[]}
   form opens a popup and does NOT wait — pair with a wait node for the callback.
wait: {"id":"w1","type":"wait","cat":"wait","x":700,"y":180,"waitTimeoutSec":120,"callbackRespType":"text","callbackRespBody":"OK","outputs":[{"key":"resultCode","type":"string"}]}
input: {"id":"i1","type":"input","cat":"input","x":480,"y":180,"waitMsg":"OTP 입력","waitFields":[{"id":"w","key":"otp","label":"OTP","type":"string"}]}
   실행 도중 사람이 입력해야 하는 OTP 등 명시된 단계에서만 사용한다. 이때 실행 상태가 WAITING이 되고 execution_resume으로 이어 간다.
   결제사가 반환한 승인번호는 승인 응답에 연결한다. MCP로 생성·수정할 때 새 실행 전 입력(@input)을 추가하지 않는다.
   기존 참조와 직접 만든 업무 화면은 보존한다. 값의 출처가 불분명하면 확인하고 임의로 입력 창을 만들지 않는다.
transform: {"id":"t1","type":"transform","cat":"transform","x":700,"y":180,"transformId":"<플러그인 id>","config":{},"fields":{"params":[],"headers":[],"body":[{"id":"b1","key":"a","value":"완료: "},{"id":"b2","key":"b","value":"{{ name@h1 }}"}]},"outputs":[{"key":"result","type":"string"}]}
   transformId 는 승인된 변환 플러그인 id 만(plugin_list). 암복호화·해시·서명·마스킹은 손으로 계산하지 말고 이 노드로 한다.
   필요한 플러그인이 없으면 만들어 승인 요청하고(plugin_script_upsert→try→submit), 알고리즘·키 출처를 모르면 사용자에게 물어라.
tcp: {"id":"tc1","type":"tcp","cat":"tcp","x":480,"y":180,"tcpHost":"127.0.0.1","tcpPort":9600,"tcpTimeoutMs":5000,"protocolId":"<프로토콜 id>","tcpMessage":"0210","tcpValues":{"계좌번호":"1122334567890"},"tcpResponseMessage":"0211","outputs":[{"key":"응답코드","type":"string"}]}
   protocolId는 프로토콜 조회·저장 응답에서 확인한 id만 사용한다. 모르면 규격을 확인하고 먼저 정의하며 id를 지어내지 않는다. 출력 키 = 응답 전문의 헤더+본문 필드 이름.
   framing/responseFraming(길이 필드·고정 길이·HEX 종료자), transport(connection="once"|"execution", idleTimeoutMs, 고정 ACK)는 노드가 아니라 protocol spec에 설정한다(flowlink_guide(protocol)). 길이·ACK 규격을 추측하지 않는다.
   연결 유지 검증은 같은 흐름의 같은 실행 위치·목적지·프로토콜 TCP 노드 두 개를 연결해 flow_run으로 한다. 별도 node_run/mock_send 호출끼리는 연결을 공유하지 않는다. 유휴 기본30초이며 완료·취소·만료·실패 시 연결을 닫고 자동 재전송하지 않는다. 동적 ACK·heartbeat·서버 Push·재시작 후 연결 복원은 지원하지 않는다.
note: {"id":"n1","type":"note","cat":"note","x":300,"y":360,"noteText":"메모","noteColor":"yellow"}   // 실행 제외
group: {"id":"g1","type":"group","cat":"group","x":220,"y":140,"groupW":396,"groupH":264,"noteColor":"gray"}   // 표시용 박스

## STYLE
- Keep flows minimal and correct. Prefer server-mode http. Always include START and END and wire them.
- Do not add ASSERT after every call. Use the minimum ASSERT nodes only for the user's explicit business outcome or a distinct acceptance criterion. Do not duplicate HTTP status/existence checks or framing/ACK/schema checks already performed by the runtime. Unknown specifications belong in a note and a clarification, not an invented condition. Preserve assertions the user already authored.
- Reuse the current graph's node ids when editing so the user's other references stay intact.
""".trim()
}
