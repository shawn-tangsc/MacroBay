import type { AnalysisDomain, EventGroupType } from '@capabilities/briefing/browser'
import {
  createEventGroupService as platformCreateEventGroupService,
  eventGroupMergeKey as platformEventGroupMergeKey,
  type AnalysisChange as PlatformAnalysisChange,
  type EventGroupPolicy,
  type EventGroupService as PlatformEventGroupService
} from '@platform/ai/analysis-run/run/eventGroupService'

/** 产品侧事件组合并窗口/复盘窗口策略；机制在平台 `run/eventGroupService`。 */
export const eventGroupPolicy: EventGroupPolicy = Object.freeze({
  version: 'cryptoMarketAnalysisTriggerPolicy.v1',
  mergeWindowMs: 20 * 60 * 1_000,
  reviewWindowMs: 120 * 60 * 1_000
})

export type AnalysisChange = PlatformAnalysisChange<AnalysisDomain, EventGroupType>
export type EventGroupService = PlatformEventGroupService<AnalysisDomain, EventGroupType>

export function eventGroupMergeKey(change: AnalysisChange): string {
  return platformEventGroupMergeKey(change, eventGroupPolicy)
}

export function createEventGroupService(deps: Readonly<{
  now: () => string
  idFactory: () => string
}>): EventGroupService {
  return platformCreateEventGroupService<AnalysisDomain, EventGroupType>(deps, eventGroupPolicy)
}
