import type { MacroResearchRuntimePorts } from '../macroSnapshotPorts'
import type { MacroResearchPlatformPorts } from '../macroSnapshot'

/** 测试夹具：把旧式「已组装运行时」投影成统一 `CapabilityRuntimePorts` 窄口。 */
export function macroResearchPlatformPortsOf(runtime: MacroResearchRuntimePorts): MacroResearchPlatformPorts {
  const reads = runtime.reads
  const repository = reads.repository
  const readPorts = {
    get: <T = unknown>(capabilityId: string): T | undefined => {
      if (capabilityId === 'event-watch') {
        return {
          ...(reads.queryMarketCalendarMonth === undefined ? {} : { queryMarketCalendarMonth: reads.queryMarketCalendarMonth })
        } as T
      }
      if (capabilityId === 'macro-research') {
        return {
          ...(reads.queryMacroMarketSnapshot === undefined ? {} : { queryMacroMarketSnapshot: reads.queryMacroMarketSnapshot }),
          ...(reads.queryMacroRatesSnapshot === undefined ? {} : { queryMacroRatesSnapshot: reads.queryMacroRatesSnapshot }),
          ...(reads.queryPolicyPath === undefined ? {} : { queryPolicyPath: reads.queryPolicyPath })
        } as T
      }
      if (capabilityId === 'market-watch') {
        return {
          queryCrossAssetSnapshot: reads.queryCrossAssetSnapshot,
          ...(reads.getCrossAssetQueryFailure === undefined ? {} : { getCrossAssetQueryFailure: reads.getCrossAssetQueryFailure }),
          ...(reads.queryMarketDivergence === undefined ? {} : { queryMarketDivergence: reads.queryMarketDivergence }),
          ...(reads.queryMacroMarketSnapshot === undefined ? {} : { queryMacroMarketSnapshot: reads.queryMacroMarketSnapshot })
        } as T
      }
      if (capabilityId === 'funds-ledger') {
        return { queryCapitalConditionsSnapshot: reads.queryCapitalConditionsSnapshot } as T
      }
      if (capabilityId === 'derivatives') return { funding: reads.funding } as T
      if (capabilityId === 'sentiment') {
        return { queryFearGreedSnapshot: reads.sentiment.queryFearGreedSnapshot } as T
      }
      if (capabilityId === 'intelligence') {
        return {
          listItems: reads.listItems,
          listRevisions: reads.listRevisions,
          ...(reads.readItem === undefined ? {} : { readItem: reads.readItem }),
          getEvidenceExcerpt: reads.evidence.getEvidenceExcerpt,
          ...(reads.queryNewsSentiment === undefined ? {} : { queryNewsSentiment: reads.queryNewsSentiment.query }),
          ...(reads.latestNewsSentiment === undefined ? {} : { listLatestNewsSentiment: reads.latestNewsSentiment }),
          ...(reads.getSourceHealth === undefined ? {} : { getSourceHealth: reads.getSourceHealth })
        } as T
      }
      return undefined
    }
  }
  const id = runtime.idFactory()
  return {
    now: runtime.now,
    newId: () => (id.startsWith('mi-es-') ? id.slice('mi-es-'.length) : id),
    readPorts,
    analysisRepository: {
      getEventGroup: (eventGroupId: string) => repository.getEventGroup(eventGroupId) as never,
      listRuns: () => repository.listRuns(),
      listSnapshots: (eventGroupId: string) => repository.listSnapshots(eventGroupId)
    } as never,
    ...(reads.webEvidence === undefined ? {} : { webEvidence: reads.webEvidence })
  }
}
