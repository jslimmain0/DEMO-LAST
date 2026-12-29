import type { SuiteRunItem } from '../api/client'
import type { GraphNode } from '../api/types'
import type { useWorkspace } from '../app/WorkspaceContext'
import { agentEnvironmentSource, type AgentEnvironmentMap } from './agentEnvironments'
import type { useEnvironment } from './environments'

type Scope = ReturnType<typeof useWorkspace>
export type SuiteTarget = { folderId: string } | { flowIds: string[] }

interface SuiteOptions {
  scope: Scope
  desktop: boolean
  environment: ReturnType<typeof useEnvironment>
  agentEnvironments: AgentEnvironmentMap
  isCurrent: () => boolean
  confirmTransfer: (message: string) => Promise<boolean>
}

function sendsPcEnvironment(node: GraphNode, bindings: AgentEnvironmentMap) {
  const type = node.type.toLowerCase()
  if (type === 'transform') return true
  if (node.executionAgent !== 'server' || !(type === 'tcp' || (type === 'http' && node.reqMode !== 'client'))) return false
  return agentEnvironmentSource({ ...node, type }, 'server', node.agentWorkspaceId ?? 'public', 'local', bindings) === 'local'
}

/** PC 변수는 승인한 서버 실행에만 담는다. PC 소유 흐름은 Kotlin이 직접 저장소를 읽는다. */
export async function executeSuite(target: SuiteTarget, options: SuiteOptions): Promise<SuiteRunItem[] | null> {
  const { scope, desktop, environment, agentEnvironments, isCurrent, confirmTransfer } = options
  const { current, resourceIdentity, api: { suitesApi, flowsApi } } = scope
  const envSource = environment.activeEnvSource() ?? current.origin
  const envName = environment.activeEnvName()
  const serverOwned = current.origin === 'server'
  const requireServer = () => {
    if (!scope.connected || scope.remoteError || !resourceIdentity?.serverUrl || (desktop && !resourceIdentity.login))
      throw new Error('서버 연결과 로그인 계정을 확인하세요.')
  }
  const check = () => {
    if (!isCurrent() || environment.activeEnvName() !== envName)
      throw new Error('공간 또는 실행 환경이 바뀌었습니다. 다시 실행하세요.')
  }
  check()
  if (envSource === 'local' && !desktop) throw new Error('내 PC 환경은 Windows 앱에서 사용할 수 있습니다.')
  if (serverOwned || envSource === 'server') requireServer()
  await environment.prepareForRun(envName)
  check()
  const selection = { envName, envSource, resourceIdentity, resourceWorkspaceId: 'public' as const, agentEnvironments }
  if (envSource === 'server' || (!serverOwned && !envName)) return suitesApi.run({ ...target, ...selection })

  const snapshot = environment.getEnvStore()
  const flowIds = 'flowIds' in target ? target.flowIds : (await suitesApi.plan(target)).map(flow => flow.id)
  if (!flowIds.length) return []
  const versionNos: Record<string, number> = {}
  let transfer = serverOwned && !!envName
  if (!serverOwned) {
    // 승인 전에 확인한 버전만 실행한다. 폴더에 새로 추가된 흐름은 포함하지 않는다.
    for (let i = 0; i < flowIds.length; i += 8) {
      check()
      const flows = await Promise.all(flowIds.slice(i, i + 8).map(id => flowsApi.get(id)))
      for (const flow of flows) {
        if ((flow.workspaceId ?? 'public') !== current.id || flow.myRole === 'VIEWER')
          throw new Error('이 공간에서 실행할 수 없는 워크플로가 있습니다.')
        versionNos[flow.id] = flow.currentVersion
        transfer ||= flow.graph.nodes.some(node => sendsPcEnvironment(node, agentEnvironments))
      }
    }
  }
  check()
  if (transfer) {
    requireServer()
    if (!await confirmTransfer(`워크플로 ${flowIds.length}개를 실행할 때 ‘${envName}’ 환경의 변수를 ${resourceIdentity?.serverUrl}에 보냅니다.`)) return null
    check()
  }
  if (environment.getEnvStore() !== snapshot) throw new Error('환경 변수가 바뀌었습니다. 다시 실행하세요.')
  return suitesApi.run({ flowIds, ...selection, ...(serverOwned ? { env: envName ? environment.activeEnvVars() : {} } : { versionNos }) })
}
