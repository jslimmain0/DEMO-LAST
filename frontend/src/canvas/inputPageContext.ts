import { createContext } from 'react'

/** 노드 데이터에 화면 전환 함수나 실행 상태를 저장하지 않는다. */
export const InputPageContext = createContext<{
  open: (nodeId: string) => void
  running: boolean
  pending?: string
} | null>(null)
