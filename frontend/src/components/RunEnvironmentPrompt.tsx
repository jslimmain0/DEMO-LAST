import { EnvSwitcher, type EnvSwitcherProps } from './EnvSwitcher'
import { Modal } from './Modal'

interface Props {
  onClose: () => void
  onChoose: NonNullable<EnvSwitcherProps['onChoose']>
}

export function RunEnvironmentPrompt({ onClose, onChoose }: Props) {
  return <Modal ariaLabel="실행 환경 선택" onClose={onClose} width={440} card={{ padding: 20, overflowY: 'auto' }}>
    <h2 className="wk-sub">실행 환경 선택</h2>
    <p className="wk-muted">환경을 선택하면 바로 실행합니다.</p>
    <EnvSwitcher compact onChoose={onChoose} />
    <div className="wk-actions"><button className="wk-btn" type="button" onClick={onClose}>취소</button></div>
  </Modal>
}
