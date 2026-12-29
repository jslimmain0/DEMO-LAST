import { Link, useLocation } from 'react-router-dom'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useEnvStore, useEnvironment, useEnvironmentSource, useEnvironmentLoadStatus } from '../lib/environments'
import { EnvManagerDialog } from './EnvManagerDialog'
import { SettingsDialog } from './SettingsDialog'
import { useAnchoredPopover } from './useAnchoredPopover'
import { AppIcon } from './AppIcon'
import { useWorkspace } from '../app/WorkspaceContext'
import { useAuth } from '../auth/AuthContext'
import { desktopApi } from '../auth/desktop'

export interface EnvSwitcherProps {
  disabled?: boolean
  compact?: boolean
  /** 실행 화면에서 선택 목록을 바로 열고, 선택한 출처와 이름으로 실행을 이어간다. */
  onChoose?: (store: ReturnType<typeof useEnvironment>, name: string) => void
}

const normalize = (value: string) => value.normalize().toLocaleLowerCase()

export function EnvSwitcher({ disabled = false, compact = false, onChoose }: EnvSwitcherProps = {}) {
  const location = useLocation()
  const resourceParams = new URLSearchParams(location.search)
  resourceParams.set('tab', 'environments')
  const scope = useWorkspace()
  const { desktop } = useAuth()
  const source = useEnvironmentSource()
  const localEnvironment = useEnvironment('local')
  const serverEnvironment = useEnvironment('server')
  const localStore = useEnvStore('local')
  const serverStore = useEnvStore('server')
  const localStatus = useEnvironmentLoadStatus('local')
  const serverStatus = useEnvironmentLoadStatus('server')
  const [dialog, setDialog] = useState<'manage' | 'connection' | null>(null)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [login, setLogin] = useState<'idle' | 'pending' | 'error'>('idle')
  const trigger = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const inline = !!onChoose
  const visible = (inline || open) && !disabled && !dialog
  const anchored = useAnchoredPopover(trigger, visible && !inline)
  useEffect(() => {
    if (visible && (inline || anchored.ready)) searchRef.current?.focus({ preventScroll: true })
  }, [visible, inline, anchored.ready])
  useEffect(() => {
    if (disabled) { setOpen(false); setDialog(null) }
  }, [disabled])
  useEffect(() => {
    // 저장 전 초안은 그대로 두고 조회 장애는 목록에서 재시도할 수 있게 한다.
    if (visible && scope.connected) void serverEnvironment.refreshEnvStore().catch(() => {})
  }, [visible, scope.connected, serverEnvironment])

  const close = () => { setOpen(false); trigger.current?.focus() }
  const connect = async () => {
    if (!scope.resourceIdentity) { setDialog('connection'); return }
    setLogin('pending')
    try { await desktopApi.loginForEnvironment(); setLogin('idle') }
    catch { setLogin('error') }
  }
  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) { event.stopPropagation(); return }
    if (inline && (event.key === 'Tab' || event.key === 'Escape')) return
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); close(); return }
    const search = event.target === searchRef.current
    const submit = search && event.key === 'Enter'
    if (!submit && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-env-option]:not(:disabled)'))
    if (submit) {
      // 같은 이름이 여러 출처에 있으면 첫 항목에 초점만 맞춘다.
      if (filter.trim() && options.length === 1 && groups.every(group => !group.available || group.status === 'ready')) options[0].click()
      else options[0]?.focus()
      return
    }
    const index = options.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown') options[index + 1]?.focus()
    else if (index > 0) options[index - 1].focus()
    else searchRef.current?.focus()
  }

  const local = { origin: 'local' as const, label: '내 PC', store: localStore, environment: localEnvironment, available: true, status: localStatus }
  const server = { origin: 'server' as const, label: '서버', store: serverStore, environment: serverEnvironment, available: scope.connected, status: serverStatus }
  const current = source.origin === 'local' ? local : server
  const { active, envs } = current.store
  const none = !active && scope.current.origin === source.origin
  const missing = active && current.available && current.status === 'ready' && !Object.hasOwn(envs, active)
  const selection = !current.available ? '서버 연결 필요' : missing ? `${current.label} 환경 다시 선택` : active ? `${current.label} 환경 · ${active}` : `${current.label} · 공통 환경`
  const display = !current.available || missing ? selection : current.label + ' · ' + (active || '공통')
  const tokens = normalize(filter).split(/\s+/).filter(Boolean)
  const groups = visible ? (desktop ? [server, local] : [server]).map(group => {
    const heading = group.origin === 'local' ? '내 PC 환경' : '서버 공용 환경'
    const names = group.available && group.status === 'ready' ? Object.keys(group.store.envs).filter(name => {
      const target = normalize(`${heading} ${name}`)
      return tokens.every(token => target.includes(token))
    }).sort((a, b) => a.localeCompare(b, 'ko')) : []
    return { ...group, heading, names }
  }) : []

  function optionsFor(group: (typeof groups)[number]) {
    if (!group.available) return <>
      <button type="button" className="fl-env-menu__item" disabled={login === 'pending'} onClick={connect}>
        {login === 'pending' ? '로그인 창 여는 중…' : scope.resourceIdentity ? '서버 로그인' : '서버 주소 설정'}
      </button>
      {login === 'error' && <>
        <p role="alert" className="fl-env-menu__status">로그인 창을 열지 못했습니다.</p>
        <button type="button" className="fl-env-menu__item" onClick={() => setDialog('connection')}>서버 연결 설정</button>
      </>}
    </>
    if (group.status === 'loading') return <p role="status" className="fl-env-menu__status">환경을 불러오는 중…</p>
    if (group.status === 'error') return <>
      <p role="alert" className="fl-env-menu__status">환경을 불러오지 못했습니다.</p>
      <button type="button" className="fl-env-menu__item" onClick={() => void group.environment.ensureEnvLoaded().catch(() => {})}>다시 불러오기</button>
    </>
    if (!group.names.length) return <p className="fl-env-menu__status">환경이 없습니다.</p>
    return group.names.map(name => {
      const selected = source.origin === group.origin && active === name
      return <button type="button" key={name} data-env-option aria-pressed={selected} className="fl-env-menu__item"
        title={`${group.label} · ${name}`} aria-label={`${group.heading} · ${name}`} onClick={() => {
          group.environment.setActiveEnv(name)
          source.setOrigin(group.origin)
          if (onChoose) onChoose(group.environment, name)
          else close()
        }}>
        <span className="fl-env-menu__name">{name}</span>
        {groups.some(other => other.origin !== group.origin && other.names.includes(name)) &&
          <small className="fl-env-menu__source">{group.label}</small>}
        {selected && <AppIcon name="check" size={16} />}
      </button>
    })
  }

  const menu = visible && <div id={inline ? undefined : 'execution-environment-menu'} ref={inline ? undefined : anchored.popupRef}
    className={inline ? 'fl-env-menu fl-env-menu--inline' : 'fl-env-menu'} style={inline ? undefined : anchored.style}
    onKeyDown={handleKey} onBlur={event => {
      if (!inline && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }}>
    {!inline && <div className="fl-env-menu__context"><strong>환경 변수 선택</strong><span>요청 위치는 바뀌지 않아요</span></div>}
    <input ref={searchRef} type="search" aria-label="환경 변수 출처와 이름 검색" value={filter}
      onChange={event => setFilter(event.target.value)} placeholder="출처 또는 환경 이름 검색" className="fl-control" />
    <div className="fl-env-menu__options">
      {!inline && !tokens.length && <button type="button" data-env-option aria-pressed={none} className="fl-env-menu__item"
        onClick={() => {
          const workspace = scope.current.origin === 'local' ? local : server
          workspace.environment.setActiveEnv(null)
          source.setOrigin(workspace.origin)
          close()
        }}>
        <span className="fl-env-menu__name">{scope.current.origin === 'local' ? '내 PC' : '서버'} · 공통 환경</span>{none && <AppIcon name="check" size={16} />}
      </button>}
      {groups.map(group => {
        if (tokens.length && group.available && group.status === 'ready' && !group.names.length) return null
        return <div key={group.origin} className="fl-env-menu__group" role="group" aria-label={group.heading}>
          <strong className="fl-env-menu__status"><AppIcon name={group.origin === 'local' ? 'monitor' : 'server'} size={13} />{group.heading}</strong>
          {optionsFor(group)}
        </div>
      })}
      {!!tokens.length && groups.every(group => !group.names.length && (!group.available || group.status === 'ready')) &&
        <p role="status" className="fl-env-menu__status">일치하는 환경이 없습니다.</p>}
    </div>
    <div className="fl-env-menu__footer">
      <button type="button" className="fl-env-menu__item" onClick={() => { close(); setDialog('manage') }}><AppIcon name="settings" size={16} />환경 관리</button>
    </div>
  </div>

  const modal = !disabled && (dialog === 'manage' ? <EnvManagerDialog onClose={() => setDialog(null)} />
    : dialog === 'connection' ? <SettingsDialog initialTab="connection" onClose={() => setDialog(null)} /> : null)
  if (inline) return <>{menu}{modal}</>
  return (
    <div className="fl-env-switcher">
      <button type="button" ref={trigger} disabled={disabled} aria-expanded={visible} aria-controls={visible ? 'execution-environment-menu' : undefined}
        aria-label={'환경 변수 · ' + selection}
        onClick={() => { if (!disabled) { setOpen(v => !v); setFilter('') } }}
        title={disabled ? '실행 준비·실행 중에는 환경을 바꿀 수 없습니다.' : missing ? `${current.label}에 ‘${active}’ 환경이 없습니다. 다시 선택하세요.` : selection}
        className={`fl-action-button fl-env-trigger${active ? ' fl-env-trigger--active' : ''}`}>
        <span className="fl-run-setting"><small>환경 변수</small><b>{display}</b></span><AppIcon name="chevronDown" size={14} />
      </button>
      {visible && createPortal(<>
        <div style={{ position: 'fixed', inset: 0, zIndex: 90 }} onClick={close} />
        {menu}
      </>, document.body)}
      {!compact && (disabled ? <button type="button" disabled title="실행을 마친 후 환경을 관리하세요." className="fl-action-button">관리<AppIcon name="arrowRight" size={14} /></button> : <Link to={`/resources?${resourceParams}`} title="환경·시크릿 전체 관리" className="fl-action-button" style={{ textDecoration: 'none' }}>관리<AppIcon name="arrowRight" size={14} /></Link>)}
      {modal}
    </div>
  )
}
