import { createContext, useContext, type MouseEvent } from 'react'
import type { Anchor, StepItem, StepOption } from './stepTargets'

interface StepActions {
  enabled: boolean
  menuPlace?: StepOption
  /** A missing place means the current selection. An explicit free place never rewires nodes. */
  open: (at: Anchor, place?: StepOption | StepOption[], item?: StepItem, existingId?: string) => void
  editWire: (at: Anchor, edgeId: string) => void
  chooseMock: (at: Anchor, option: StepOption) => void
  close: () => void
}

export const StepContext = createContext<StepActions>({enabled:false,open:()=>{},editWire:()=>{},chooseMock:()=>{},close:()=>{}})
export const useStepActions = () => useContext(StepContext)

// Handle이 연결 동작을 처리한 뒤 React Flow의 바깥 노드에 선택 클릭까지 전달되면
// 속성 패널이 열리면서 두 번째로 누를 카드가 움직인다.
export function stopPortSelection(event: MouseEvent<HTMLDivElement>) {
  if ((event.target as Element).closest('.react-flow__handle')) event.stopPropagation()
}
