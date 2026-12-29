'use strict'
const $ = (s) => document.querySelector(s)
const groups = [
  {
    name: '첫 화면',
    title: '워크플로 목록에서 업무 홈으로',
    desc: '실행할 때는 업무 홈을, 만들고 편집할 때는 제작실을 사용합니다.',
    root: ['first-home.jpg', '처음에는 빈 워크플로 목록과 새로 만들기 버튼이 보였습니다.'],
    base: [
      'base-home.png',
      '실행자와 제작자가 같은 화면에서 워크플로 카드, 폴더, 환경 변수와 관리 메뉴를 함께 봤습니다.',
    ],
    views: ['home', 'task'],
  },
  {
    name: '노드 설정',
    title: '노드와 오른쪽 설정 패널을 더 넓게',
    desc: '같은 1440px 화면에서 설정 패널을 왼쪽으로 340px 끌어 비교했습니다.',
    root: ['first-panel.jpg', '가상계좌 발급 예제의 노드가 가로로 이어지는 초기 시안입니다.'],
    base: ['base-panel.png', '결제 호출 노드의 폭은 약 230px입니다. 속성 패널은 400px까지만 넓어졌습니다.'],
    views: ['wide', 'selected'],
  },
  {
    name: '페이지',
    title: '워크플로 자체가 실행 페이지로',
    desc: '상단 탭을 바꾸면 같은 워크플로를 노드와 입력 폼으로 번갈아 볼 수 있습니다.',
    root: ['first-env.jpg', '초기 시안은 요청 주소, 헤더와 본문을 노드 안에서 설정했습니다.'],
    base: [
      'base-panel.png',
      '작업 직전 편집기에는 별도 페이지 탭이 없었습니다. 워크플로를 편집하고 실행하는 화면이 같았습니다.',
    ],
    views: ['page', 'workflow', 'mobile', 'result'],
  },
  {
    name: '서버 환경',
    title: '내 PC에서 서버 QA로 실행',
    desc: '요청을 보내는 위치와 변수 값을 가져오는 위치를 분리해서 보여 줍니다.',
    root: ['first-env.jpg', '최초 시안에서는 변수 칩을 요청 본문의 값에 연결했습니다.'],
    base: [
      'base-env.png',
      '내 PC와 서버 환경은 이미 선택할 수 있었습니다. 선택한 환경을 확인하려면 상단 메뉴를 살펴봐야 했습니다.',
    ],
    views: ['env', 'applied'],
  },
  {
    name: '실행',
    title: '주문번호를 넣고 한 번만 조회',
    desc: '필요한 값과 환경이 준비되면 바로 실행합니다. 입력이나 확인이 필요한 경우에만 창을 엽니다.',
    root: ['first-panel.jpg', '처음에는 노드가 연결된 화면 위쪽에 실행 버튼이 있었습니다.'],
    base: [
      'base-plan.png',
      '서버 QA를 선택하고 실행해도 계획 창이 열렸습니다. ‘이 계획으로 실행’을 한 번 더 눌러야 했습니다.',
    ],
    views: ['receipt', 'entry'],
  },
]
const states = {
  home: [
    '업무 홈',
    'home.png',
    '최근 실행 상태와 열기·실행 버튼을 보여 줍니다. 입력 없이 동작하는 업무는 목록에서 바로 실행합니다.',
  ],
  task: [
    '입력 폼',
    'task.png',
    '주문번호만 입력하는 결제 승인 조회 화면입니다. 설정을 수정하려면 페이지 편집으로 돌아갑니다.',
  ],
  wide: [
    '확장 740px',
    'wide.png',
    '경계선을 왼쪽으로 끌어 주소와 요청 설정을 더 넓게 봅니다. 이 화면에서는 940px까지 늘릴 수 있고, 경계선을 더블클릭하면 400px로 돌아갑니다.',
  ],
  selected: [
    '기본 400px',
    'flow.png',
    '결제 호출 노드 폭이 약 330px로 늘었습니다. 패널을 넓혀도 선택한 노드를 볼 수 있습니다.',
  ],
  page: [
    '페이지',
    'page.png',
    '워크플로의 주문번호가 입력란으로 바뀝니다. 오른쪽에서 승인 번호를 결과로 선택하면 왼쪽에 바로 표시됩니다.',
  ],
  workflow: [
    '워크플로',
    'manager.png',
    '페이지에서 워크플로로 돌아와도 선택한 노드, 환경, 페이지 초안과 입력값이 유지됩니다.',
  ],
  mobile: ['모바일', 'mobile.png', '모바일 폭에서 입력란과 버튼, 결과가 어떻게 보이는지 확인할 수 있습니다.'],
  result: ['결과', 'result.png', '모바일 미리보기에서 PAY-1048을 조회해 모의 승인 번호 DEMO-1048을 확인했습니다.'],
  env: ['환경 목록', 'env.png', '이름이 같은 QA를 서버 공용 환경과 내 PC 환경으로 구분해 보여 줍니다.'],
  applied: [
    '적용 후',
    'manager.png',
    '실행 위치는 내 PC, 워크플로 환경은 서버 QA로 표시됩니다. 변수 값을 복사할 필요가 없습니다.',
  ],
  receipt: [
    '조회 결과',
    'receipt.png',
    '모의 승인 번호 DEMO-1048과 실행에 사용한 내 PC 워크플로 · 서버 환경 QA를 확인합니다.',
  ],
  entry: [
    '실행 페이지',
    'task.png',
    'PAY-1048을 입력하고 승인 조회를 누르면 결과로 이동합니다. 이미 선택한 환경은 다시 묻지 않습니다.',
  ],
}
const nav = $('#nav'),
  options = $('#options'),
  movie = $('#movie'),
  video = $('video'),
  zoom = $('#focus')
let group = -1,
  current = '',
  prior = false
function button(name, cb) {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = name
  b.onclick = cb
  return b
}
groups.forEach((g, i) => nav.append(button(g.name, () => show(i))))
function show(i, key = groups[i].views[0], update = true) {
  const g = groups[i]
  if (group !== i) {
    group = i
    ;[...nav.children].forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)))
    options.replaceChildren(...g.views.map((k) => button(states[k][0], () => show(group, k))))
  }
  current = key
  const [label, file, text] = states[key]
  ;[...options.children].forEach((b, j) => b.setAttribute('aria-pressed', String(g.views[j] === current)))
  $('#first').setAttribute('aria-pressed', String(!prior))
  $('#prior').setAttribute('aria-pressed', String(prior))
  $('#compareTitle').textContent = g.title
  $('#titletext').textContent =
    i === 1 && !prior
      ? '노드를 선택하고 오른쪽 패널의 경계선을 왼쪽으로 끌면 요청 설정을 더 넓게 볼 수 있습니다.'
      : g.desc
  document.title = 'FlowLink · ' + g.name + ' 비교'
  $('#baseline').innerHTML = prior ? '작업 직전<span>816ad37</span>' : '최초 시안<span>896b76b</span>'
  const [old, comment] = prior ? g.base : g.root
  for (const [n, p, copy] of [
    ['old', old, comment],
    ['new', file, text],
  ]) {
    const img = $('#' + n + 'Image img')
    img.src = './' + p
    img.alt = copy
    $('#' + n + 'Text').textContent = copy
  }
  $('#next span').textContent = groups[(i + 1) % groups.length].name
  $('#source').textContent =
    (prior ? '작업 전 원본 빌드와 r7 · 모의 결제' : '첫 커밋에 저장된 캡처와 r7 실행 화면') +
    ' · 이미지를 누르면 확대됩니다.'
  if (update) {
    const hash = '#' + (prior ? 'base-' : '') + key
    try {
      history.replaceState(null, '', hash)
    } catch {
      location.hash = hash
    }
  }
}
function load() {
  let k = location.hash.slice(1)
  prior = k.startsWith('base-')
  if (prior) k = k.slice(5)
  const i = groups.findIndex((g) => g.views.includes(k))
  if (i >= 0) show(i, k, false)
  else show(0, 'home', false)
}
$('#first').onclick = () => {
  prior = false
  show(group, current)
}
$('#prior').onclick = () => {
  prior = true
  show(group, current)
}
$('#next').onclick = () => {
  show((group + 1) % groups.length)
  window.scrollTo(0, 0)
}
window.addEventListener('hashchange', load)
window.addEventListener('keydown', (e) => {
  if (movie.open || zoom.open || e.metaKey || e.altKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight'].includes(e.key))
    return
  const step = e.key === 'ArrowLeft' ? -1 : 1
  e.preventDefault()
  if (options.contains(document.activeElement)) {
    const items = groups[group].views,
      j = (items.indexOf(current) + step + items.length) % items.length
    show(group, items[j])
    options.children[j].focus({ preventScroll: true })
  } else if ($('#base').contains(document.activeElement)) {
    prior = step === 1
    show(group, current)
    $(prior ? '#prior' : '#first').focus({ preventScroll: true })
  } else {
    show((group + step + groups.length) % groups.length)
    nav.children[group].focus({ preventScroll: true })
  }
})
for (const id of ['old', 'new']) {
  $('#' + id + 'Image').onclick = () => {
    const img = $('#' + id + 'Image img')
    $('#full').src = img.src
    $('#full').alt = img.alt
    $('#fullLink').href = img.src
    $('#focusName').textContent =
      (id === 'old' ? (prior ? '작업 직전' : '최초 시안') : '현재 r7') +
      ' · ' +
      (id === 'old' ? groups[group].name : states[current][0])
    zoom.showModal()
  }
}
$('#watch').onclick = () => {
  movie.showModal()
  video.play().catch(() => {})
}
$('#close').onclick = () => movie.close()
$('#closeFocus').onclick = () => zoom.close()
movie.addEventListener('close', () => video.pause())
for (const d of [movie, zoom])
  d.addEventListener('click', (e) => {
    if (e.target === d) d.close()
  })
load()
for (const name of new Set([
  ...Object.values(states).map((item) => item[1]),
  ...groups.flatMap((g) => [g.base[0], g.root[0]]),
]))
  new Image().src = './' + name
