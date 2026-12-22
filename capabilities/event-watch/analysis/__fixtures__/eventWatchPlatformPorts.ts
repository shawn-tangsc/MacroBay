import type { EventWatchRuntimePorts, EventWatchPlatformPorts } from '../calendarSnapshot'

/**
 * 测试夹具：把旧式「已组装运行时」投影成统一 `CapabilityRuntimePorts` 窄口，
 * 让快照用例直接走平台装配路径（不经过已删除的过渡入口）。
 */
export function eventWatchPlatformPortsOf(runtime: EventWatchRuntimePorts): EventWatchPlatformPorts {
  const reads = runtime.reads
  const readPorts = {
    get: <T = unknown>(capabilityId: string): T | undefined => {
      if (capabilityId === 'event-watch') {
        return {
          queryMarketCalendarMonth: reads.queryMarketCalendarMonth,
          queryMacroEconomicCalendarMonth: () => ({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })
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
          ...(reads.queryMacroMarketSnapshot === undefined ? {} : { queryMacroMarketSnapshot: reads.queryMacroMarketSnapshot }),
          projectAnalysisContext: reads.projectOtherDomains
        } as T
      }
      if (capabilityId === 'intelligence') {
        return {
          ...(reads.getSourceHealth === undefined ? {} : { getSourceHealth: reads.getSourceHealth }),
          ...(reads.listRevisions === undefined ? {} : { listRevisions: reads.listRevisions }),
          ...(reads.evidence === undefined ? {} : { getEvidenceExcerpt: reads.evidence.getEvidenceExcerpt }),
          ...(reads.queryNewsSentiment === undefined ? {} : { queryNewsSentiment: reads.queryNewsSentiment.query })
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
      getEventGroup: (eventGroupId: string) => reads.getEventGroup(eventGroupId) as never,
      listRuns: () => reads.listRuns?.() ?? [],
      listSnapshots: (eventGroupId: string) => reads.listSnapshots(eventGroupId)
    } as never,
    ...(reads.webEvidence === undefined ? {} : { webEvidence: reads.webEvidence })
  }
}
