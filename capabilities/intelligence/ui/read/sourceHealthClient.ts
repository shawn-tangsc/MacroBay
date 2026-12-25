import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import { INTELLIGENCE_IPC_CHANNELS } from '../../contracts/intelligenceIpcMethods'
import type {
  MarketIntelligenceQueryResult,
  SourceCoverageAsOf,
  SourceHealthData
} from '../../contracts/intelligenceQueryContracts'

type Invoke = (method: string, payload?: unknown) => Promise<unknown>

function isSourceEntry(value: unknown): value is SourceCoverageAsOf {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  if (typeof entry.sourceId !== 'string') return false
  if (entry.latestSuccessAt !== undefined && typeof entry.latestSuccessAt !== 'string') return false
  if (entry.latestFailureAt !== undefined && typeof entry.latestFailureAt !== 'string') return false
  return true
}

function isSourceHealthResult(value: unknown): value is MarketIntelligenceQueryResult<SourceHealthData> {
  if (typeof value !== 'object' || value === null) return false
  const data = (value as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return false
  const sources = (data as { sources?: unknown }).sources
  return Array.isArray(sources) && sources.every(isSourceEntry)
}

/**
 * 来源健康只读客户端（申猴·情报黑市用）：走 `intelligence.getSourceHealth`。
 * 读失败/桥断/形状不符原样抛给调用方落「采集状态没有读出来」，不吞成空来源。
 */
export type SourceHealthClient = Readonly<{
  getSources: (input: Readonly<{ asOf: string }>) => Promise<MarketIntelligenceQueryResult<SourceHealthData>>
}>

export function createSourceHealthClient(invoke: Invoke = invokeRegisteredMethod): SourceHealthClient {
  return {
    getSources: async (input) => {
      const result = await invoke(INTELLIGENCE_IPC_CHANNELS.getSourceHealth, input)
      if (!isSourceHealthResult(result)) throw new Error('Source health response is malformed.')
      return result
    }
  }
}

export const sourceHealthClient = createSourceHealthClient()
