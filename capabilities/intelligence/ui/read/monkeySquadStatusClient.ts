import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import type { MonkeySquadStatusResult } from '../../contracts/monkeySquadStatus'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function isSquadStatusResult(value: unknown): value is MonkeySquadStatusResult {
  if (typeof value !== 'object' || value === null) return false
  const result = value as Record<string, unknown>
  if (result.state === 'unavailable') return typeof result.reason === 'string'
  if (result.state !== 'available') return false
  const sources = result.sources as Record<string, unknown> | undefined
  return typeof result.asOf === 'string'
    && Array.isArray(result.members)
    && typeof sources === 'object' && sources !== null
    && (sources.analysisRuns === 'available' || sources.analysisRuns === 'unavailable')
    && (sources.taskRegistry === 'available' || sources.taskRegistry === 'unavailable')
}

/**
 * 申猴班组真实状态只读客户端（申猴·情报黑市用）。
 * 只走只读通道取全部小弟；抛错/桥断原样抛给调用方落「读失败」，不吞成空名单或空闲。
 */
export type MonkeySquadStatusClient = Readonly<{
  getStatus: () => Promise<MonkeySquadStatusResult>
}>

export function createMonkeySquadStatusClient(invoke: Invoke = invokeRegisteredMethod): MonkeySquadStatusClient {
  return {
    getStatus: async () => {
      const result = await invoke(INTELLIGENCE_IPC_CHANNELS.getMonkeySquadStatus)
      if (!isSquadStatusResult(result)) throw new Error('Monkey squad status response is malformed.')
      return result
    }
  }
}

export const monkeySquadStatusClient = createMonkeySquadStatusClient()
