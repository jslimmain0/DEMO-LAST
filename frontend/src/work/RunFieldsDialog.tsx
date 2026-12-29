import type { WorkScreen } from '../api/types'
import { AppIcon } from '../components/AppIcon'
import { Modal } from '../components/Modal'
import { TaskFields } from './TaskFields'
import { taskValues } from './taskValues'

export function RunFieldsDialog({ screen, initial, onClose, onRun }: {
  screen: WorkScreen
  initial: Record<string, unknown>
  onClose: () => void
  onRun: (values: Record<string, unknown>) => void
}) {
  return <Modal ariaLabel="실행 입력" onClose={onClose} width={492} closeOnBackdrop={false}>
    <form className="fl-run-fields" autoComplete="off" onSubmit={event => {
      event.preventDefault()
      onRun(taskValues(event.currentTarget, screen.fields))
    }}>
      <h2>{screen.title}</h2>
      <TaskFields fields={screen.fields} initial={initial} disabled={false}/>
      <footer>
        <button type="button" className="wk-btn" onClick={onClose}>취소</button>
        <button type="submit" className="wk-btn primary"><AppIcon name="play" size={15}/>{screen.submit || '실행'}</button>
      </footer>
    </form>
  </Modal>
}
