import { useState } from 'react'
import type { FieldLink } from '../binding/requestFields'
import { comparison, quickConditions, type SimpleCondition } from '../binding/simpleCondition'
import './condition-builder.css'

type Apply = (condition: string) => void

function Comparison({ link, current, onApply }: { link: FieldLink; current?: SimpleCondition; onApply: Apply }) {
  const [op, setOp] = useState(current?.op ?? '==')
  const [value, setValue] = useState(current?.value ?? '')
  const { type } = link
  const numeric = type === 'number'
  const expression = comparison(link, op, value)
  const problem = !expression ? (numeric ? '유효한 숫자를 입력하세요.' : '토큰은 조건식에 직접 넣어 주세요.')
    : expression.length > 2000 ? '조건식은 2,000자까지 입력할 수 있습니다.' : ''
  const disabled = !!problem || (current?.op === op && current.value === value)
  const apply = () => { if (!disabled) onApply(expression) }

  return (
    <>
      <div className="fl-condition-actions">
        {quickConditions(link).map(({ label, expression }) => (
          <button key={label} type="button" aria-pressed={current?.quick === label}
            onClick={() => onApply(expression)}>{label}</button>
        ))}
      </div>
      {(numeric || type === 'string') && <>
        <div className="fl-condition-compare">
          <select aria-label="비교 방법" value={op} onChange={e => setOp(e.target.value)}>
            <option value="==">같음</option>
            <option value="!=">다름</option>
            {numeric && <>
              <option value=">=">이상</option>
              <option value="<=">이하</option>
              <option value=">">초과</option>
              <option value="<">미만</option>
            </>}
          </select>
          <input aria-label="비교할 값" placeholder={numeric ? '비교할 숫자' : '비교할 문자'} value={value}
            inputMode={numeric ? 'decimal' : 'text'} onChange={e => setValue(e.target.value)}
            aria-invalid={!!value && !!problem} autoComplete="off"
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                apply()
              }
            }} />
          <button type="button" disabled={disabled} onClick={apply}>조건 적용</button>
        </div>
        {value && problem && <span role="alert">{problem}</span>}
      </>}
    </>
  )
}

export function ConditionBuilder({ links, current, onApply }: {
  links: FieldLink[]
  current?: SimpleCondition
  onApply: Apply
}) {
  const [token, setToken] = useState(current?.link.token ?? '')
  const chosen = links.find(link => link.token === token)
  return (
    <div role="group" aria-label="앞 단계 값으로 조건 만들기" className="fl-condition-builder">
      <label>앞 단계 값
        <select aria-label="앞 단계 값 선택" value={chosen?.token ?? ''} onChange={e => setToken(e.target.value)}>
          <option value="">비교할 항목 선택</option>
          {links.map(link => (
            <option key={link.token} value={link.token}>
              {link.label}{link.label !== link.key && ` (${link.key})`} · {link.source}
            </option>
          ))}
        </select>
      </label>
      {chosen && <Comparison key={chosen.token + chosen.type} link={chosen} current={current?.link.token === chosen.token ? current : undefined} onApply={onApply} />}
    </div>
  )
}
