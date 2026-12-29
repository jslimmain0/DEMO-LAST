import type { ChoiceKind, FieldOption, GraphNode, NumberRules } from '../api/types'

export const choiceKinds = { select: '선택 목록', radio: '단일 선택', multiselect: '복수 선택' } satisfies Record<ChoiceKind, string>

export function isChoice(kind: unknown): kind is ChoiceKind {
  return typeof kind === 'string' && Object.hasOwn(choiceKinds, kind)
}

export type Options = (string | FieldOption)[] | null | undefined

export function optionRows(items: Options): FieldOption[] {
  if (!Array.isArray(items)) return []
  return items.map(item => typeof item === 'string' ? { label: item, value: item } : {
    label: typeof item?.label === 'string' ? item.label : '',
    value: typeof item?.value === 'string' ? item.value : '',
    ...(item?.selected === true && { selected: true }),
  })
}

// 표시 이름만 입력하면 그 이름을 보낸다. 0으로 시작하는 거래 코드는 문자열로 유지한다.
export function choiceList(kind: ChoiceKind, items: Options) {
  const choices: FieldOption[] = []
  const values = new Set<string>()
  let problem = ''
  const legacy = Array.isArray(items) && items.every(item => typeof item === 'string')
  let defaults = 0
  for (const [i, item] of optionRows(items).entries()) {
    const label = item.label.trim()
    const value = item.value.trim() || label
    const original = items?.[i]
    const invalid = typeof original !== 'string' && (!original ||
      (original.value !== undefined && typeof original.value !== 'string') ||
      (original.selected != null && typeof original.selected !== 'boolean'))
    if (!label || invalid) {
      problem ||= `${i + 1}번 선택지의 표시 이름과 값을 확인하세요.`
      continue
    }
    if (values.has(value)) {
      // 예전 문자열 목록의 공백·중복 정리 동작은 그대로 유지한다.
      if (!legacy) problem ||= `${i + 1}번 전송 값이 중복됩니다.`
      continue
    }
    values.add(value)
    if (item.selected) defaults++
    const selected = item.selected && (defaults === 1 || kind === 'multiselect')
    choices.push({ label, value, ...(selected && { selected: true }) })
  }
  if (defaults > 1 && kind !== 'multiselect') problem ||= '기본값을 하나만 선택하세요.'
  if (!choices.length) problem = '선택지를 추가하세요.'
  return { choices, problem }
}

function asSingle(options: FieldOption[]) {
  const first = options.findIndex(item => item.selected)
  return options.map((v, i) => v.selected && i !== first ? { ...v, selected: false } : v)
}

export function optionPatch(kind: string, options: Options) {
  if (!isChoice(kind)) return {}
  if (!options?.length) return { options: [{ label: '', value: '' }] }
  if (kind !== 'multiselect' && options.some(v => typeof v !== 'string' && v.selected)) {
    return { options: asSingle(optionRows(options)) }
  }
  return {}
}

export function isInputStep(node: GraphNode) {
  // GraphNode.effectiveType의 이전 wait 형식도 그대로 편집한다.
  return node.type === 'input' || (node.type === 'wait' && !node.formAction?.trim() &&
    node.waitTimeoutSec == null && node.callbackRespType == null && node.callbackRespBody == null && !!node.waitFields?.length)
}

export function rangeIssue({ min, max, integer }: NumberRules) {
  if ((min != null && !Number.isFinite(min)) || (max != null && !Number.isFinite(max))) return '숫자 범위를 확인하세요.'
  if (min != null && max != null && min > max) return '최솟값을 최댓값 이하로 지정하세요.'
  if (integer && min != null && max != null && Math.ceil(min) > max) return '범위 안에 정수가 없습니다.'
}

export function numberIssue(value: number, rules: NumberRules) {
  if (!Number.isFinite(value)) return '숫자를 입력하세요.'
  if (rules.integer && !Number.isSafeInteger(value)) return '정수로 입력하세요.'
  if (rules.min != null && value < rules.min) return String(rules.min) + ' 이상으로 입력하세요.'
  if (rules.max != null && value > rules.max) return String(rules.max) + ' 이하로 입력하세요.'
}

// 거래를 시작하기 전에 실제로 사용될 입력 노드를 확인한다.
export function inputIssue(nodes: GraphNode[]) {
  for (const node of nodes) {
    if (!isInputStep(node)) continue
    const keys = new Set<string>()
    for (const [index, field] of (node.waitFields ?? []).entries()) {
      const key = field.key?.trim()
      const problem = !key ? '출력 키를 입력하세요.' : keys.has(key) ? '출력 키가 중복됩니다.' :
        isChoice(field.type) ? choiceList(field.type, field.options).problem :
          field.type === 'number' ? rangeIssue(field) : undefined
      if (problem) return { nodeId: node.id, index, message: [node.name || '사용자 입력', field.label || key || (index + 1) + '번 항목', problem].join(' · ') }
      keys.add(key)
    }
  }
}

// 엑셀 두 열(이름, 값) 또는 한 줄에 한 항목. 쉼표는 표시 이름의 일부일 수 있다.
export function pasteChoices(text: string): FieldOption[] {
  return text.split(/\r\n?|\n/).filter(line => line.trim()).map(line => {
    const [label, ...value] = line.split('\t')
    return { label: label.trim(), value: value.join('\t').trim() }
  })
}

export function readChoice(data: FormData, name: string, kind: ChoiceKind, options: Options) {
  const { choices } = choiceList(kind, options)
  const valid = new Set(choices.map(o => o.value))
  if (kind === 'multiselect') {
    const selected = data.getAll(name)
    if (!selected.length || selected.some(v => typeof v !== 'string' || !valid.has(v))) return
    return [...new Set(selected as string[])]
  }
  const value = data.get(name)
  return typeof value === 'string' && valid.has(value) ? value : undefined
}
